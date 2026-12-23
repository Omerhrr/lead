import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { AppError, notFound } from "@/platform/errors"
import { emit } from "@/platform/events"
import * as mail from "@/modules/mail"
import * as billing from "@/modules/billing"
import { isSuppressed } from "@/modules/leads"
import type { Lead, Mailbox, Workspace } from "@prisma/client"

/** Every email to a lead goes through here: suppression, footer, unsubscribe, record. */
export async function deliver(
  ws: Workspace,
  lead: Lead,
  mailbox: Mailbox,
  input: { kind: "touch" | "autopilot" | "manual"; subject: string; body: string; ics?: string }
) {
  if (lead.status === "suppressed" || (await isSuppressed(ws.id, lead.email, lead.domain))) {
    throw new AppError("This contact is on the do-not-contact list")
  }
  await billing.allow(ws.id, "email")
  const thread = await db.message.findMany({ where: { leadId: lead.id, messageId: { not: null } }, orderBy: { createdAt: "asc" }, select: { messageId: true } })
  const last = thread.at(-1)
  const unsubscribeUrl = `${config.appUrl}/u/${lead.unsubToken}`
  const footer = `\n\n--\n${[ws.companyName, ws.postalAddress].filter(Boolean).join(", ")}\nDon't want these emails? ${unsubscribeUrl}`
  const subject = input.kind === "touch" && !last ? input.subject : `Re: ${input.subject.replace(/^(re:\s*)+/i, "")}`
  const { messageId } = await mail.send(mailbox, {
    to: lead.email, subject, text: input.body + footer, fromName: ws.senderName,
    inReplyTo: last?.messageId ?? undefined, references: thread.map((m) => m.messageId!), unsubscribeUrl, ics: input.ics,
  })
  await db.message.create({
    data: { leadId: lead.id, direction: "out", kind: input.kind, status: "sent", subject, body: input.body, messageId, mailboxId: mailbox.id },
  })
  await db.sendLog.create({ data: { mailboxId: mailbox.id, campaignId: lead.campaignId, kind: input.kind } })
  await billing.record(ws.id, "email")
  await emit(ws.id, "email.sent", { leadId: lead.id, email: lead.email, kind: input.kind, subject })
}

/** Keep a conversation on the mailbox that started it. */
export async function mailboxFor(workspaceId: string, mailboxId: string | null) {
  const box =
    (mailboxId && (await db.mailbox.findFirst({ where: { id: mailboxId, workspaceId, status: "active" } }))) ||
    (await db.mailbox.findFirst({ where: { workspaceId, status: "active" }, orderBy: { createdAt: "asc" } }))
  if (!box) throw new AppError("No active mailbox")
  return box
}

export async function sendManual(workspaceId: string, leadId: string, body: string) {
  const lead = await db.lead.findFirst({ where: { id: leadId, workspaceId }, include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } } })
  if (!lead) throw notFound("Lead")
  if (!lead.messages.length) throw new AppError("There is no conversation with this lead yet")
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  await deliver(ws, lead, await mailboxFor(workspaceId, lead.mailboxId), { kind: "manual", subject: lead.messages[0].subject, body })
  await db.lead.update({ where: { id: leadId }, data: { replyDueAt: null, nextTouchAt: null } })
  await db.task.updateMany({ where: { leadId, type: "reply_review", status: "open" }, data: { status: "done" } })
}
