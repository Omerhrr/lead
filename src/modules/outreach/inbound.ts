// What happens when real mail arrives.
import { db } from "@/platform/db"
import { emit } from "@/platform/events"
import { config } from "@/platform/config"
import * as llm from "@/modules/llm"
import * as mail from "@/modules/mail"
import { suppress } from "@/modules/leads"

export type Intent = "interested" | "question" | "not_interested" | "unsubscribe" | "out_of_office" | "other"
const INTENTS: Intent[] = ["interested", "question", "not_interested", "unsubscribe", "out_of_office", "other"]

/** Drop quoted history so only what the lead just wrote is read. */
export function newText(text: string) {
  const lines = text.replace(/\r/g, "").split("\n")
  const cut = lines.findIndex((l) => /^\s*>/.test(l) || /^On .+wrote:\s*$/.test(l) || /^-{2,}\s*Original Message/i.test(l))
  return (cut === -1 ? lines : lines.slice(0, cut)).join("\n").trim() || text.trim()
}

async function classify(workspaceId: string, text: string, auto: boolean): Promise<Intent> {
  // opt-outs and auto-replies are decided by rules, never left to a model
  if (/\b(unsubscribe|remove me|take me off|stop (emailing|contacting)|do not (email|contact)|don'?t (email|contact))\b/i.test(text)) return "unsubscribe"
  if (auto || /out of (the )?office|automatic reply|auto-?reply|on (annual |parental )?leave/i.test(text)) return "out_of_office"
  try {
    const r = await llm.json<{ intent: Intent }>(workspaceId, `Classify this reply to a sales email. Key: intent, one of ${INTENTS.join(", ")}.`, text.slice(0, 3000), 200)
    return INTENTS.includes(r.intent) ? r.intent : "other"
  } catch {
    return "other" // left for a person
  }
}

export async function handleIncoming(workspaceId: string, m: mail.Incoming, mailboxId: string) {
  if (m.bounced.length) return handleBounce(workspaceId, m.bounced, mailboxId)
  if (m.messageId && (await db.message.findFirst({ where: { messageId: m.messageId, direction: "in", lead: { workspaceId } } }))) return

  const threaded = m.references.length
    ? await db.message.findFirst({ where: { messageId: { in: m.references }, direction: "out", lead: { workspaceId } }, include: { lead: true } })
    : null
  const lead = threaded?.lead ?? (await db.lead.findFirst({ where: { workspaceId, email: m.from, touchCount: { gt: 0 } }, orderBy: { createdAt: "desc" } }))
  if (!lead) return // not part of a campaign: leave the person's own mail alone

  const text = newText(m.text).slice(0, 10_000)
  const intent = await classify(workspaceId, text, m.autoSubmitted)
  await db.message.create({
    data: { leadId: lead.id, direction: "in", kind: "reply", status: "received", subject: m.subject, body: text, messageId: m.messageId || null, mailboxId, intent },
  })
  await emit(workspaceId, "reply.received", { leadId: lead.id, email: lead.email, intent, text: text.slice(0, 1000) })
  if (intent === "out_of_office") {
    // try again in a week rather than treating a robot as an answer
    if (lead.nextTouchAt) await db.lead.update({ where: { id: lead.id }, data: { nextTouchAt: new Date(Date.now() + 7 * 86_400_000) } })
    return
  }

  const answer = intent === "interested" || intent === "question"
  await db.lead.update({
    where: { id: lead.id },
    data: {
      nextTouchAt: null, // any real reply ends the follow-up sequence
      stage: intent === "unsubscribe" ? "unsubscribed" : intent === "not_interested" ? "closed" : intent === "interested" ? "interested" : "replied",
      isHot: intent === "interested" || (lead.isHot && intent === "question"),
      replyDueAt: answer ? new Date(Date.now() + config.replyDelayMs) : null,
    },
  })
  if (intent === "unsubscribe") {
    await suppress(workspaceId, [lead.email], "unsubscribe")
    await emit(workspaceId, "lead.unsubscribed", { leadId: lead.id, email: lead.email })
  } else if (intent === "interested") {
    await emit(workspaceId, "lead.interested", { leadId: lead.id, email: lead.email, company: lead.company })
  } else if (intent === "other") {
    await db.task.create({ data: { workspaceId, leadId: lead.id, type: "reply_review", title: `Read the reply from ${lead.name || lead.email}`, body: text.slice(0, 2000) } })
    await emit(workspaceId, "task.created", { leadId: lead.id, type: "reply_review" })
  }
}

async function handleBounce(workspaceId: string, addresses: string[], mailboxId: string) {
  for (const email of addresses) {
    const lead = await db.lead.findFirst({ where: { workspaceId, email, touchCount: { gt: 0 } } })
    if (!lead || lead.stage === "bounced") continue
    await suppress(workspaceId, [email], "hard bounce")
    await db.lead.update({ where: { id: lead.id }, data: { stage: "bounced" } })
    await emit(workspaceId, "email.bounced", { leadId: lead.id, email })
  }
  // too many bounces damage the sender's reputation: stop that mailbox
  const recent = await db.message.findMany({ where: { mailboxId, direction: "out" }, orderBy: { createdAt: "desc" }, take: 50, select: { leadId: true } })
  const bounced = await db.lead.count({ where: { id: { in: recent.map((r) => r.leadId) }, stage: "bounced" } })
  if (bounced >= 3 && bounced / Math.max(1, recent.length) > 0.05) {
    await mail.pause(mailboxId, `Paused automatically: ${bounced} of the last ${recent.length} emails bounced`)
  }
}
