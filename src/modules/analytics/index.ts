import { db } from "@/platform/db"
import { DAY } from "@/platform/time"

export async function overview(workspaceId: string, campaignId?: string) {
  const where = { workspaceId, ...(campaignId ? { campaignId } : {}) }
  const count = (w: object) => db.lead.count({ where: { ...where, ...w } })
  const [leads, approved, contacted, replied, interested, booked, bounced, unsubscribed, openTasks] = await Promise.all([
    count({}), count({ status: "approved" }), count({ touchCount: { gt: 0 } }), count({ messages: { some: { direction: "in", intent: { not: "out_of_office" } } } }),
    count({ isHot: true }), count({ stage: "booked" }), count({ stage: "bounced" }), count({ stage: "unsubscribed" }),
    db.task.count({ where: { workspaceId, status: "open" } }),
  ])
  const sent = await db.message.findMany({
    where: { direction: "out", status: "sent", createdAt: { gte: new Date(Date.now() - 14 * DAY) }, lead: where },
    select: { createdAt: true },
  })
  const daily = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(Date.now() - (13 - i) * DAY).toISOString().slice(0, 10)
    return { day, sent: sent.filter((m) => m.createdAt.toISOString().startsWith(day)).length }
  })
  return { leads, approved, contacted, replied, interested, booked, bounced, unsubscribed, openTasks, replyRate: contacted ? replied / contacted : 0, daily }
}

export async function campaignList(workspaceId: string, archived = false) {
  const rows = await db.campaign.findMany({ where: { workspaceId, status: archived ? "archived" : { not: "archived" } }, orderBy: { createdAt: "desc" } })
  return Promise.all(rows.map(async (c) => {
    const s = await overview(workspaceId, c.id)
    return {
      id: c.id, name: c.name, status: c.status, pauseReason: c.pauseReason, sourcingNote: c.sourcingNote, sourcing: c.sourcingTarget > 0,
      leads: s.leads, approved: s.approved, contacted: s.contacted, replied: s.replied, interested: s.interested, booked: s.booked,
    }
  }))
}

export async function variantStats(campaignId: string) {
  const variants = await db.variant.findMany({ where: { campaignId } })
  return Promise.all(variants.map(async (v) => ({
    ...v,
    sent: await db.lead.count({ where: { campaignId, variantId: v.id, touchCount: { gt: 0 } } }),
    interested: await db.lead.count({ where: { campaignId, variantId: v.id, isHot: true } }),
  })))
}

/** What happened in a period, by campaign, message angle, email number and where leads came from. */
export async function report(workspaceId: string, input: { campaignId?: string; days?: number } = {}) {
  const days = input.days ?? 30
  const from = new Date(Math.floor(Date.now() / DAY) * DAY - (days - 1) * DAY)
  const scope = { workspaceId, ...(input.campaignId ? { campaignId: input.campaignId } : {}) }
  const [campaigns, leads] = await Promise.all([
    db.campaign.findMany({ where: { workspaceId, ...(input.campaignId ? { id: input.campaignId } : {}) }, include: { variants: true } }),
    // anyone who was sent to or wrote back in the period
    db.lead.findMany({
      where: { ...scope, messages: { some: { createdAt: { gte: from } } } },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    }),
  ])
  const meetings = await db.meeting.findMany({ where: { workspaceId, status: "confirmed", createdAt: { gte: from } } })
  const scoped = new Set((await db.lead.findMany({ where: { id: { in: meetings.map((m) => m.leadId) }, ...scope }, select: { id: true } })).map((l) => l.id))
  const meetingIds = new Set(meetings.filter((m) => scoped.has(m.leadId)).map((m) => m.leadId))
  const stopped = await db.suppression.findMany({ where: { workspaceId, type: "email", reason: { in: ["unsubscribe", "hard bounce"] }, createdAt: { gte: from } } })
  const emails = new Map((await db.lead.findMany({ where: { ...scope, email: { in: stopped.map((s) => s.value) } }, select: { email: true } })).map((l) => [l.email, true]))

  const inPeriod = (d: Date) => d >= from
  const byDay = new Map(Array.from({ length: days }, (_, i) => {
    const day = new Date(from.getTime() + i * DAY).toISOString().slice(0, 10)
    return [day, { day, sent: 0, replies: 0 }]
  }))
  const intents: Record<string, number> = {}
  const steps = new Map<number, { step: number; sent: number; replies: number }>()
  const stepRow = (n: number) => steps.get(n) ?? steps.set(n, { step: n, sent: 0, replies: 0 }).get(n)!
  const rows = leads.map((l) => {
    let touches = 0
    let answered = false
    let sent = 0
    let first = false
    let replied = false
    let interested = false
    for (const m of l.messages) {
      const now = inPeriod(m.createdAt)
      const day = byDay.get(m.createdAt.toISOString().slice(0, 10))
      if (m.direction === "out") {
        if (m.kind === "touch") {
          touches++
          if (now) { stepRow(touches).sent++; if (touches === 1) first = true }
        }
        if (now) { sent++; if (day) day.sent++ }
      } else if (m.intent !== "out_of_office" && now) {
        replied = true
        if (day) day.replies++
        intents[m.intent ?? "other"] = (intents[m.intent ?? "other"] ?? 0) + 1
        if (m.intent === "interested") interested = true
        // credit the email that got the first answer
        if (!answered && touches) stepRow(touches).replies++
      }
      if (m.direction === "in" && m.intent !== "out_of_office") answered = true
    }
    return { campaignId: l.campaignId, variantId: l.variantId, source: l.source, sent, first, replied, interested, meeting: meetingIds.has(l.id) }
  })

  const sum = (list: typeof rows) => {
    const contacted = list.filter((r) => r.first).length
    return {
      sent: list.reduce((n, r) => n + r.sent, 0), contacted,
      replies: list.filter((r) => r.replied).length, interested: list.filter((r) => r.interested).length, meetings: list.filter((r) => r.meeting).length,
      // of the people first written to in this period, how many answered
      replyRate: contacted ? list.filter((r) => r.first && r.replied).length / contacted : 0,
    }
  }
  return {
    from: from.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), days,
    totals: {
      ...sum(rows), meetings: meetingIds.size,
      bounced: stopped.filter((s) => s.reason === "hard bounce" && emails.has(s.value)).length,
      unsubscribed: stopped.filter((s) => s.reason === "unsubscribe" && emails.has(s.value)).length,
    },
    intents,
    campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, ...sum(rows.filter((r) => r.campaignId === c.id)) })).filter((c) => c.sent || c.replies),
    angles: campaigns.flatMap((c) => c.variants.map((v) => ({ campaign: c.name, label: v.label, angle: v.angle, ...sum(rows.filter((r) => r.variantId === v.id)) }))).filter((a) => a.sent || a.replies),
    steps: [...steps.values()].sort((a, b) => a.step - b.step),
    sources: [...new Set(rows.map((r) => r.source))].map((source) => ({ source, ...sum(rows.filter((r) => r.source === source)) })),
    daily: [...byDay.values()],
  }
}

export type Report = Awaited<ReturnType<typeof report>>

export function reportText(r: Report) {
  const t = r.totals
  return [
    `${r.from} to ${r.to}`,
    `Emails sent: ${t.sent}. New people written to: ${t.contacted}.`,
    `Replies: ${t.replies}. Interested: ${t.interested}. Meetings: ${t.meetings}.`,
    `Reply rate: ${Math.round(t.replyRate * 100)}%. Bounced: ${t.bounced}. Unsubscribed: ${t.unsubscribed}.`,
    ...r.campaigns.map((c) => `\n${c.name}: ${c.sent} sent, ${c.replies} replies, ${c.interested} interested, ${c.meetings} meetings`),
  ].join("\n")
}

export function reportCsv(r: Report) {
  const cell = (v: unknown) => {
    const s = String(v ?? "")
    // a leading = + - @ would run as a formula in a spreadsheet
    return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
  }
  const head = ["Section", "Name", "Sent", "People first emailed", "Replies", "Interested", "Meetings"]
  const line = (section: string, name: string, x: { sent: number; contacted?: number; replies: number; interested?: number; meetings?: number }) =>
    [section, name, x.sent, x.contacted ?? "", x.replies, x.interested ?? "", x.meetings ?? ""]
  return [
    head,
    line("Total", `${r.from} to ${r.to}`, r.totals),
    ...r.campaigns.map((c) => line("Campaign", c.name, c)),
    ...r.angles.map((a) => line("Message angle", `${a.campaign} ${a.label}: ${a.angle}`, a)),
    ...r.steps.map((s) => line("Email number", String(s.step), s)),
    ...r.sources.map((s) => line("Lead source", s.source, s)),
    ...r.daily.map((d) => line("Day", d.day, d)),
  ].map((row) => row.map(cell).join(",")).join("\r\n")
}
