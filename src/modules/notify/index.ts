// Emails to the person who runs this: warm leads, waiting replies, things that broke.
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { DAY, today } from "@/platform/time"
import { subscribe, type EventName } from "@/platform/events"
import * as problems from "@/platform/problems"
import * as mail from "@/modules/mail"
import * as analytics from "@/modules/analytics"

export async function queue(workspaceId: string, key: string, subject: string, body: string) {
  await db.notification.upsert({ where: { workspaceId_key: { workspaceId, key } }, update: {}, create: { workspaceId, key, subject: subject.slice(0, 150), body } })
}

export async function recipient(workspaceId: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  if (ws.alertEmail) return ws.alertEmail
  if (config.ownerEmail) return config.ownerEmail
  const owner = await db.membership.findFirst({ where: { workspaceId, role: "owner" }, include: { user: true } })
  return owner?.user.email ?? ""
}

async function onEvent(workspaceId: string, event: EventName, data: any) {
  if (!["lead.interested", "task.created", "meeting.booked", "campaign.paused"].includes(event)) return
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  if (!ws.alerts) return
  const lead = data?.leadId ? await db.lead.findUnique({ where: { id: data.leadId }, include: { messages: { orderBy: { createdAt: "desc" }, take: 1, where: { direction: "in" } } } }) : null
  const who = lead ? lead.name || lead.email : ""
  const said = lead?.messages[0] ? `\n\nThey wrote:\n${lead.messages[0].body.slice(0, 800)}` : ""
  const open = (page: string) => `\n\nOpen Jidout: ${config.appUrl}/#${page}`
  const stamp = lead?.messages[0]?.id ?? Date.now()
  if (event === "lead.interested" && lead) await queue(workspaceId, `interested:${stamp}`, `${who} is interested`, `${who}, ${lead.company} (${lead.email}) answered with interest.${said}${open("inbox")}`)
  if (event === "task.created" && data.type === "reply_review" && lead) await queue(workspaceId, `reply:${stamp}`, `A reply from ${who} is waiting for you`, `This one needs you before anything is sent.${said}${open("tasks")}`)
  // one you recorded yourself is not news to you
  if (event === "meeting.booked" && lead && data.source !== "manual") await queue(workspaceId, `meeting:${lead.id}:${new Date(data.startsAt).getTime()}`, `Meeting booked with ${who}`, `${who} (${lead.email}) booked ${new Date(data.startsAt).toUTCString()}.${open("inbox")}`)
  if (event === "campaign.paused" && data.reason) await queue(workspaceId, `paused:${data.id}:${today()}`, `Campaign paused: ${data.name}`, `${data.reason}${open(`campaigns/${data.id}`)}`)
}

export const register = () => subscribe("notify", onEvent)

/** Turn a broken mailbox into a problem, and clear it once it works again. */
async function checkMailboxes() {
  for (const box of await db.mailbox.findMany()) {
    const key = `mail:${box.id}`
    const why = box.status === "paused" ? (/automatically|invalid|password|534|535|limit/i.test(box.pauseReason ?? "") ? box.pauseReason : null) : box.lastError
    if (why) await problems.report(box.workspaceId, key, `${box.email}: ${why}`)
    else await problems.clear(box.workspaceId, key)
  }
  // mailboxes that were removed
  const ids = new Set((await db.mailbox.findMany({ select: { id: true } })).map((b) => `mail:${b.id}`))
  for (const p of await db.problem.findMany({ where: { key: { startsWith: "mail:" } } })) if (!ids.has(p.key)) await problems.clear(p.workspaceId, p.key)
}

/** Email each new problem once, and again daily while it lasts. A short hiccup is not worth a message. */
async function alertProblems() {
  for (const p of await db.problem.findMany({ where: { since: { lte: new Date(Date.now() - 10 * 60_000) } } })) {
    const ws = await db.workspace.findUnique({ where: { id: p.workspaceId } })
    if (ws?.alerts) await queue(p.workspaceId, `problem:${p.key}:${today()}`, "Something in Jidout needs attention", `${p.message}\n\nFailing since ${p.since.toUTCString()}.\n\n${config.appUrl}`)
  }
}

/** On Mondays, last week in a few lines. */
async function weekly() {
  if (new Date().getUTCDay() !== 1 || new Date().getUTCHours() < 6) return
  for (const ws of await db.workspace.findMany({ where: { weeklyReport: true, NOT: { reportedOn: today() } } })) {
    await db.workspace.update({ where: { id: ws.id }, data: { reportedOn: today() } })
    const r = await analytics.report(ws.id, { days: 7 })
    if (r.totals.sent || r.totals.replies) await queue(ws.id, `weekly:${today()}`, "Your week in Jidout", `${analytics.reportText(r)}\n\nFull report: ${config.appUrl}/#reports`)
  }
}

async function send(workspaceId: string, to: string, subject: string, body: string) {
  if (await mail.sendSystemMail(to, subject, body)) return
  const box = await db.mailbox.findFirst({ where: { workspaceId, status: "active" } })
  if (!box) throw new Error("no mailbox to send from")
  await mail.send(box, { to, subject, text: body, fromName: "Jidout" })
}

/** The worker's pass: notice problems, then send what is queued. */
export async function flush() {
  await checkMailboxes()
  await alertProblems()
  await weekly()
  for (const n of await db.notification.findMany({ where: { sentAt: null, attempts: { lt: 5 } }, orderBy: { createdAt: "asc" }, take: 10 })) {
    try {
      const to = await recipient(n.workspaceId)
      if (!to) continue
      await send(n.workspaceId, to, n.subject, n.body)
      await db.notification.update({ where: { id: n.id }, data: { sentAt: new Date() } })
    } catch (e) {
      console.error("[notify]", e instanceof Error ? e.message : e)
      await db.notification.update({ where: { id: n.id }, data: { attempts: n.attempts + 1 } })
    }
  }
  await db.notification.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * DAY) } } })
}

export async function health(workspaceId: string) {
  const rows = await db.problem.findMany({ where: { workspaceId }, orderBy: { since: "asc" } })
  const list = rows.map((p) => ({ message: p.message, since: p.since }))
  if (problems.workerStalled()) list.unshift({ message: "The background worker has stopped: nothing is being sent or read. Restart the app.", since: new Date() })
  return { ok: !list.length, problems: list }
}
