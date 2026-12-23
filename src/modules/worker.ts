// The single background loop. SQLite + one server process, so no queue service.
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import * as mail from "@/modules/mail"
import * as knowledge from "@/modules/knowledge"
import * as leads from "@/modules/leads"
import * as outreach from "@/modules/outreach"
import * as webhooks from "@/modules/webhooks"
import * as notify from "@/modules/notify"
import { beat } from "@/platform/problems"

const g = globalThis as { jidoutTimer?: ReturnType<typeof setInterval>; jidoutBusy?: boolean }

const safely = async (what: string, fn: () => Promise<unknown>) => {
  try {
    await fn()
  } catch (e) {
    console.error(`[worker] ${what}:`, e instanceof Error ? e.message : e)
  }
}

export async function runOnce() {
  if (g.jidoutBusy) return
  g.jidoutBusy = true
  try {
    webhooks.register()
    notify.register()
    beat()
    await safely("mailbox setup", mail.ensureEnvMailbox)
    await safely("learning", knowledge.resumeLearning)
    for (const box of await db.mailbox.findMany()) {
      await safely("inbox", () => mail.sync(box, (m) => outreach.handleIncoming(box.workspaceId, m, box.id)))
    }
    for (const l of await db.lead.findMany({ where: { replyDueAt: { lte: new Date() } }, select: { id: true }, take: 20 })) {
      await safely("reply", () => outreach.answerDue(l.id))
    }
    for (const c of await db.campaign.findMany({ where: { OR: [{ status: "sending" }, { sourcingTarget: { gt: 0 } }] }, select: { id: true, status: true, sourcingTarget: true } })) {
      // runs on its own so a long search never delays sending
      if (c.sourcingTarget > 0) void safely("lead search", () => leads.runSourcing(c.id))
      if (c.status === "sending") {
        await safely("send", () => outreach.sendDue(c.id))
        await safely("optimise", () => outreach.optimize(c.id))
      }
    }
    await safely("calendar", outreach.syncCalendars)
    await safely("re-reading", knowledge.refreshDue)
    await safely("webhooks", webhooks.deliverPending)
    await safely("alerts", notify.flush)
    beat()
  } finally {
    g.jidoutBusy = false
  }
}

export function startWorker() {
  webhooks.register()
  notify.register()
  if (g.jidoutTimer || !config.workerEnabled) return
  beat()
  g.jidoutTimer = setInterval(() => void runOnce(), config.workerMs)
}
