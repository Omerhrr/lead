import { db } from "@/platform/db"
import { notFound } from "@/platform/errors"
import { emit } from "@/platform/events"
import { bookMeeting } from "./meetings"
import { sendManual } from "./send"
import { AppError } from "@/platform/errors"
import { mailboxFor, deliver } from "./send"
import { invitation } from "./calendar"

export { deliver, sendManual } from "./send"
export { handleIncoming, newText } from "./inbound"
export { sendDue, answerDue, optimize, pValue } from "./engine"
export { bookMeeting }
export { connectCalendar, syncCalendar, syncCalendars, parseCalendar, invitation } from "./calendar"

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
  // tasks made before drafts had their own field kept the suggestion in the body
  return rows.map((t) => (!t.draft && t.title.startsWith("Review the suggested reply") ? { ...t, draft: t.body, body: "" } : t))
}

/** Send the answer for a waiting reply: the suggestion, or your own words. */
export async function sendTaskReply(workspaceId: string, taskId: string, body?: string) {
  const task = (await tasks(workspaceId)).find((t) => t.id === taskId && t.type === "reply_review")
  if (!task) throw new AppError("That reply is no longer waiting", 404)
  const text = (body ?? task.draft).trim()
  if (!text) throw new AppError("Write the reply first")
  // claimed first, so two clicks never send two emails
  const claimed = await db.task.updateMany({ where: { id: taskId, status: "open" }, data: { status: "done" } })
  if (!claimed.count) throw new AppError("That reply is already being sent")
  try {
    await sendManual(workspaceId, task.leadId, text)
  } catch (e) {
    await db.task.update({ where: { id: taskId }, data: { status: "open" } })
    throw e
  }
  return { sent: true }
}

/** Record a meeting and email the lead a calendar invitation. */
export async function invite(workspaceId: string, leadId: string, input: { startsAt: Date; minutes: number; location?: string }) {
  const lead = await db.lead.findFirst({ where: { id: leadId, workspaceId }, include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } } })
  if (!lead) throw new AppError("Lead not found", 404)
  if (!lead.messages.length) throw new AppError("There is no conversation with this lead yet")
  if (input.startsAt < new Date()) throw new AppError("That time has passed")
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  const box = await mailboxFor(workspaceId, lead.mailboxId)
  const location = input.location?.trim() ?? ""
  const title = `${ws.companyName || ws.senderName} and ${lead.company || lead.name || lead.email}`
  const ics = invitation({
    uid: `${lead.id}-${input.startsAt.getTime()}@jidout`, start: input.startsAt, minutes: input.minutes, title, location,
    from: { name: ws.senderName, email: box.email }, to: { name: lead.name || lead.email, email: lead.email },
  })
  const body = `I've sent you a calendar invitation for our call.${location ? ` We'll meet here: ${location}` : ""}\n\n${ws.senderName}`
  await deliver(ws, lead, box, { kind: "manual", subject: lead.messages[0].subject, body, ics })
  await bookMeeting(workspaceId, leadId, input.startsAt, "manual")
  return { sent: true }
}

export const closeTask = (workspaceId: string, id: string, status: "done" | "dismissed") =>
  db.task.updateMany({ where: { id, workspaceId }, data: { status } })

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
