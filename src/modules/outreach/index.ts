import { db } from "@/platform/db"
import { notFound } from "@/platform/errors"
import { emit } from "@/platform/events"

export { deliver, sendManual } from "./send"
export { handleIncoming, newText } from "./inbound"
export { sendDue, answerDue, optimize, pValue } from "./engine"

export async function inbox(workspaceId: string, filter: "all" | "hot" | "replied" = "all") {
  const leads = await db.lead.findMany({
    where: { workspaceId, messages: { some: {} }, ...(filter === "hot" ? { isHot: true } : filter === "replied" ? { messages: { some: { direction: "in" } } } : {}) },
    include: { messages: { orderBy: { createdAt: "desc" }, take: 1 }, campaign: { select: { name: true } } },
    take: 300,
  })
  return leads
    .map((l) => ({
      leadId: l.id, name: l.name, email: l.email, company: l.company, campaign: l.campaign.name, stage: l.stage, isHot: l.isHot,
      lastAt: l.messages[0].createdAt, lastDirection: l.messages[0].direction, preview: l.messages[0].body.slice(0, 160),
    }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())
}

export async function tasks(workspaceId: string) {
  const rows = await db.task.findMany({ where: { workspaceId, status: "open" }, orderBy: { createdAt: "asc" }, take: 200 })
  return rows
}

export const closeTask = (workspaceId: string, id: string, status: "done" | "dismissed") =>
  db.task.updateMany({ where: { id, workspaceId }, data: { status } })

export async function bookMeeting(workspaceId: string, leadId: string, startsAt: Date, source: "manual" | "cal" = "manual", externalId?: string) {
  const lead = await db.lead.findFirst({ where: { id: leadId, workspaceId } })
  if (!lead) throw notFound("Lead")
  const data = { workspaceId, leadId, startsAt, source, status: "confirmed" }
  if (externalId) await db.meeting.upsert({ where: { externalId }, update: data, create: { ...data, externalId } })
  else await db.meeting.create({ data })
  await db.lead.update({ where: { id: leadId }, data: { stage: "booked", isHot: true, nextTouchAt: null, replyDueAt: null } })
  await emit(workspaceId, "meeting.booked", { leadId, email: lead.email, startsAt })
}

/** Cal.com booking webhook: a real booking by someone we emailed. */
export async function calBooking(event: string, payload: { uid?: string; startTime?: string; attendees?: Array<{ email?: string }> }) {
  if (!payload.uid) return false
  if (event === "BOOKING_CANCELLED") {
    await db.meeting.updateMany({ where: { externalId: payload.uid }, data: { status: "cancelled" } })
    return true
  }
  if (event !== "BOOKING_CREATED" && event !== "BOOKING_RESCHEDULED") return false
  const email = payload.attendees?.[0]?.email?.toLowerCase()
  const lead = email ? await db.lead.findFirst({ where: { email }, orderBy: { createdAt: "desc" } }) : null
  if (!lead || !payload.startTime) return false
  await bookMeeting(lead.workspaceId, lead.id, new Date(payload.startTime), "cal", payload.uid)
  return true
}

export const meetings = async (workspaceId: string) => {
  const rows = await db.meeting.findMany({ where: { workspaceId }, orderBy: { startsAt: "desc" }, take: 100 })
  const leads = await db.lead.findMany({ where: { id: { in: rows.map((r) => r.leadId) } }, select: { id: true, name: true, email: true, company: true } })
  return rows.map((r) => ({ ...r, lead: leads.find((l) => l.id === r.leadId) }))
}

export async function unsubscribe(token: string) {
  const lead = await db.lead.findUnique({ where: { unsubToken: token } })
  if (!lead) return false
  const { suppress } = await import("@/modules/leads")
  await suppress(lead.workspaceId, [lead.email], "unsubscribe")
  await db.lead.update({ where: { id: lead.id }, data: { stage: "unsubscribed" } })
  await emit(lead.workspaceId, "lead.unsubscribed", { leadId: lead.id, email: lead.email })
  return true
}
