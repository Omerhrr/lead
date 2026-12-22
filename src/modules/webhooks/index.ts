// Outbound webhooks, signed and retried.
import { db } from "@/platform/db"
import { hmac, newToken } from "@/platform/crypto"
import { subscribe, EVENT_NAMES } from "@/platform/events"
import { assertPublicUrl, safeFetch } from "@/platform/safe-fetch"
import { AppError } from "@/platform/errors"

export function register() {
  subscribe("webhooks", async (workspaceId, event, data) => {
    const hooks = await db.webhook.findMany({ where: { workspaceId, active: true } })
    for (const h of hooks.filter((h) => h.events === "*" || h.events.split(",").includes(event))) {
      await db.webhookDelivery.create({ data: { webhookId: h.id, event, payload: JSON.stringify({ event, at: new Date().toISOString(), data }) } })
    }
  })
}

export async function deliverPending() {
  const due = await db.webhookDelivery.findMany({ where: { status: "pending", nextAt: { lte: new Date() } }, take: 20 })
  for (const d of due) {
    const hook = await db.webhook.findUnique({ where: { id: d.webhookId } })
    let response = "webhook removed"
    let ok = false
    if (hook?.active) {
      try {
        const t = Math.floor(Date.now() / 1000)
        const { res } = await safeFetch(hook.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Jidout-Event": d.event, "X-Jidout-Signature": `t=${t},v1=${hmac(hook.secret, `${t}.${d.payload}`)}` },
          body: d.payload,
        })
        ok = res.ok
        response = String(res.status)
      } catch (e) {
        response = e instanceof Error ? e.message.slice(0, 200) : "failed"
      }
    }
    const attempts = d.attempts + 1
    await db.webhookDelivery.update({
      where: { id: d.id },
      data: { attempts, response, status: ok ? "ok" : attempts >= 6 || !hook?.active ? "failed" : "pending", nextAt: new Date(Date.now() + 2 ** attempts * 60_000) },
    })
  }
}

export async function create(workspaceId: string, url: string, events: string[]) {
  await assertPublicUrl(url).catch((e) => { throw new AppError(e.message) })
  if (events.some((e) => e !== "*" && !(EVENT_NAMES as string[]).includes(e))) throw new AppError(`Events: ${EVENT_NAMES.join(", ")} or *`)
  const secret = `whsec_${newToken(24)}`
  await db.webhook.create({ data: { workspaceId, url, events: events.join(",") || "*", secret } })
  return { secret }
}

export async function list(workspaceId: string) {
  const hooks = await db.webhook.findMany({ where: { workspaceId } })
  return Promise.all(hooks.map(async ({ secret: _s, ...h }) => ({
    ...h, recent: await db.webhookDelivery.findMany({ where: { webhookId: h.id }, orderBy: { createdAt: "desc" }, take: 5, select: { event: true, status: true, response: true, createdAt: true } }),
  })))
}

export const remove = (workspaceId: string, id: string) => db.webhook.deleteMany({ where: { id, workspaceId } })
