// The worker's passes: send what is due, answer what needs answering, tune.
import { db } from "@/platform/db"
import { DAY, startOfDay, today, withinSchedule } from "@/platform/time"
import { emit } from "@/platform/events"
import * as llm from "@/modules/llm"
import * as mail from "@/modules/mail"
import * as knowledge from "@/modules/knowledge"
import * as campaigns from "@/modules/campaigns"
import { isSuppressed } from "@/modules/leads"
import { deliver, mailboxFor } from "./send"

/** At most one email per campaign per pass, so sending is spread through the day. */
export async function sendDue(campaignId: string) {
  const c = await db.campaign.findUnique({ where: { id: campaignId }, include: { variants: true } })
  if (!c || c.status !== "sending" || !withinSchedule(c)) return false
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: c.workspaceId } })
  const sentToday = await db.sendLog.count({ where: { kind: "touch", campaignId, createdAt: { gte: startOfDay() } } })
  if (sentToday >= c.dailyLimit) return false

  const due = await db.lead.findMany({
    where: {
      campaignId, status: "approved",
      OR: [{ touchCount: 0 }, { touchCount: { lt: c.maxTouches }, nextTouchAt: { lte: new Date() }, stage: "contacted" }],
    },
    orderBy: [{ touchCount: "desc" }, { score: "desc" }],
    take: 10,
    include: { messages: { where: { direction: "out" }, orderBy: { createdAt: "asc" } } },
  })
  for (const row of due) {
    const { messages, ...lead } = row
    if (lead.lastError && lead.nextTouchAt && lead.nextTouchAt > new Date()) continue
    if (await isSuppressed(c.workspaceId, lead.email, lead.domain)) {
      await db.lead.update({ where: { id: lead.id }, data: { status: "suppressed" } })
      continue
    }
    // one person gets one sequence, whichever campaigns they appear in
    const box = await mailboxFor(c.workspaceId, lead.mailboxId).catch(() => null)
    const free = box && (await mail.remainingToday(box)) > 0 ? box : await anyFreeMailbox(c.workspaceId, lead.touchCount === 0)
    if (!free) continue // this thread's mailbox is full today; others may not be
    try {
      const variantId = lead.variantId ?? campaigns.pickVariant(c.variants)
      const content = lead.touchCount === 0 && lead.draftBody
        ? { subject: lead.draftSubject, body: lead.draftBody }
        : await campaigns.writeTouch(c, ws, { ...lead, variantId }, lead.touchCount, messages.map((m) => m.body))
      // follow-ups stay in the first email's thread
      const subject = messages[0]?.subject ?? content.subject
      await deliver(ws, lead, free, { kind: "touch", subject, body: content.body })
      const touchCount = lead.touchCount + 1
      await db.lead.update({
        where: { id: lead.id },
        data: {
          touchCount, variantId, mailboxId: free.id, stage: "contacted", lastError: null,
          nextTouchAt: touchCount < c.maxTouches ? new Date(Date.now() + c.delayDays * DAY) : null,
        },
      })
      if (c.linkedinTasks && touchCount === 1) await linkedinTask(c, ws, lead)
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : "send failed"
      await db.lead.update({ where: { id: lead.id }, data: { lastError: message.slice(0, 300), nextTouchAt: new Date(Date.now() + 3600_000) } })
      // bad password or Gmail's own limit: stop the mailbox instead of hammering it
      if (/invalid login|username and password|5\.4\.5|daily user sending|534|535/i.test(message)) await mail.pause(free.id, message)
      return false
    }
  }
  return false
}

async function anyFreeMailbox(workspaceId: string, newConversation: boolean) {
  if (!newConversation) return null // a thread is never moved to another address
  for (const box of await db.mailbox.findMany({ where: { workspaceId, status: "active" } })) {
    if ((await mail.remainingToday(box)) > 0) return box
  }
  return null
}

async function linkedinTask(c: { workspaceId: string; offer: string }, ws: { senderName: string }, lead: { id: string; name: string; company: string; facts: string; linkedinUrl: string; email: string }) {
  const note = await llm.json<{ note: string }>(
    c.workspaceId,
    "Write a LinkedIn connection note under 280 characters from the sender to this person. No pitch, no invented facts. Key: note.",
    `Sender: ${ws.senderName}. Offer: ${c.offer}\nPerson: ${lead.name} at ${lead.company}. Facts: ${lead.facts}`
  ).catch(() => null)
  if (!note?.note) return
  await db.task.create({
    data: {
      workspaceId: c.workspaceId, leadId: lead.id, type: "linkedin",
      title: `Connect with ${lead.name || lead.company} on LinkedIn`,
      body: `${note.note}${lead.linkedinUrl ? `\n\n${lead.linkedinUrl}` : ""}`,
    },
  })
  await emit(c.workspaceId, "task.created", { leadId: lead.id, type: "linkedin" })
}

/** Answer warm replies, but only from known facts; otherwise ask the person. */
export async function answerDue(leadId: string) {
  const claimed = await db.lead.updateMany({ where: { id: leadId, replyDueAt: { lte: new Date() } }, data: { replyDueAt: null } })
  if (!claimed.count) return
  const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId }, include: { campaign: true, messages: { orderBy: { createdAt: "asc" } } } })
  if (lead.status !== "approved") return
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: lead.workspaceId } })
  const theirLast = lead.messages.filter((m) => m.direction === "in").at(-1)?.body.slice(0, 2000) ?? ""
  const review = async (title: string, body: string, draft = "") => {
    await db.task.create({ data: { workspaceId: ws.id, leadId, type: "reply_review", title, body, draft } })
    await emit(ws.id, "task.created", { leadId, type: "reply_review" })
  }
  try {
    const theirs = lead.messages.filter((m) => m.direction === "in").slice(-2).map((m) => m.body).join("\n")
    const known = (await knowledge.context(ws.id, { campaignId: lead.campaignId, question: theirs })).text
    const r = await llm.json<{ reply: string; confident: boolean }>(
      ws.id,
      `You answer a reply to a sales email on behalf of ${ws.senderName}. Under 90 words, plain text, no signature. State only what is in Knowledge or the conversation; never invent prices, dates, features or promises.${ws.bookingUrl ? ` If they want to talk, give this booking link: ${ws.bookingUrl}` : " Do not propose specific times."} Keys: reply, confident (false if answering needs anything not in Knowledge).`,
      `Knowledge:\n${known}\nCampaign: ${lead.campaign.offer}\nConversation with ${lead.name || lead.email}:\n${lead.messages.map((m) => `${m.direction === "out" ? "Us" : "Them"}: ${m.body}`).join("\n\n")}`
    )
    const inCount = lead.messages.filter((m) => m.kind === "autopilot").length
    const body = `${r.reply?.trim()}\n\n${ws.senderName}`
    if (!r.reply) throw new Error("empty reply")
    // a link we never gave it must not go out on its own
    const strange = (r.reply.match(/https?:\/\/[^\s)>\]]+/g) ?? []).some((u) => {
      const link = u.replace(/[.,;:!?]+$/, "")
      return !known.includes(link) && link !== ws.bookingUrl
    })
    if (!lead.campaign.autopilot || lead.campaign.status !== "sending" || r.confident !== true || inCount >= 4 || strange) {
      return review(`Review the suggested reply to ${lead.name || lead.email}`, theirLast, body)
    }
    await deliver(ws, lead, await mailboxFor(ws.id, lead.mailboxId), { kind: "autopilot", subject: lead.messages.at(-1)?.subject || "our conversation", body })
  } catch (e) {
    await review(`Reply to ${lead.name || lead.email} yourself`, `${theirLast}\n\nThe autopilot could not answer: ${e instanceof Error ? e.message : "error"}`)
  }
}

/** Probability that two reply rates differ by chance (two-proportion z-test). */
export function pValue(k1: number, n1: number, k2: number, n2: number) {
  const p = (k1 + k2) / (n1 + n2)
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
  if (!se) return 1
  const z = Math.abs(k1 / n1 - k2 / n2) / se
  const t = 1 / (1 + 0.2316419 * z)
  return 2 * 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
}

/** Once a day: retire weak angles, pause campaigns that are not working, scale ones that are. */
export async function optimize(campaignId: string) {
  const c = await db.campaign.findUnique({ where: { id: campaignId }, include: { variants: true } })
  if (!c?.autoOptimize || c.status !== "sending" || c.optimizedOn === today()) return
  await db.campaign.update({ where: { id: c.id }, data: { optimizedOn: today() } })
  const leads = await db.lead.findMany({ where: { campaignId, touchCount: { gt: 0 } }, select: { variantId: true, stage: true, isHot: true } })
  const won = (l: { stage: string | null; isHot: boolean }) => l.isHot || l.stage === "booked"

  const arms = c.variants.filter((v) => v.active).map((v) => {
    const mine = leads.filter((l) => l.variantId === v.id)
    return { id: v.id, sent: mine.length, won: mine.filter(won).length }
  }).sort((a, b) => b.won / (b.sent || 1) - a.won / (a.sent || 1))
  const [best, ...rest] = arms
  for (const arm of rest) {
    if (best.sent >= 30 && arm.sent >= 30 && pValue(best.won, best.sent, arm.won, arm.sent) < 0.05) {
      await db.variant.update({ where: { id: arm.id }, data: { active: false } })
    }
  }

  const winners = leads.filter(won).length
  if (leads.length >= 100 && winners === 0) {
    await campaigns.setStatus(c.workspaceId, c.id, "paused", "Paused automatically: 100 people contacted with no interest. Change the brief or the audience.")
  } else if (leads.length >= 50 && winners / leads.length >= 0.03 && c.dailyLimit < 50) {
    await db.campaign.update({ where: { id: c.id }, data: { dailyLimit: Math.min(50, Math.ceil(c.dailyLimit * 1.2)) } })
  }
}
