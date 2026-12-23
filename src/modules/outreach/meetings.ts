import { db } from "@/platform/db"
import { notFound } from "@/platform/errors"
import { emit } from "@/platform/events"

export async function bookMeeting(workspaceId: string, leadId: string, startsAt: Date, source: "manual" | "cal" | "calendar" = "manual", externalId?: string) {
  const lead = await db.lead.findFirst({ where: { id: leadId, workspaceId } })
  if (!lead) throw notFound("Lead")
  const data = { workspaceId, leadId, startsAt, source, status: "confirmed" }
  if (externalId) await db.meeting.upsert({ where: { externalId }, update: data, create: { ...data, externalId } })
  else await db.meeting.create({ data })
  await db.lead.update({ where: { id: leadId }, data: { stage: "booked", isHot: true, nextTouchAt: null, replyDueAt: null } })
  await emit(workspaceId, "meeting.booked", { leadId, email: lead.email, startsAt, source })
}

