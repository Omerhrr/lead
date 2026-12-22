// Usage is always recorded. Charging for it is the SaaS switch: set
// BILLING_MODE=metered and implement `allow` against a balance or a plan.
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { AppError } from "@/platform/errors"

export type UsageKind = "email" | "llm_tokens" | "search" | "page"

export async function record(workspaceId: string, kind: UsageKind, quantity = 1) {
  await db.usageEvent.create({ data: { workspaceId, kind, quantity: Math.round(quantity) } })
}

export async function allow(_workspaceId: string, _kind: UsageKind) {
  if (config.billing === "off") return
  throw new AppError("Metered billing is not implemented yet; set BILLING_MODE=off", 501)
}

export async function usage(workspaceId: string, days = 30) {
  const rows = await db.usageEvent.groupBy({
    by: ["kind"],
    where: { workspaceId, createdAt: { gte: new Date(Date.now() - days * 86_400_000) } },
    _sum: { quantity: true },
  })
  return { days, billing: config.billing, totals: Object.fromEntries(rows.map((r) => [r.kind, r._sum.quantity ?? 0])) }
}
