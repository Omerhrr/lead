import { db } from "@/platform/db"

const clean = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/^@/, "").replace(/\/.*$/, "")

export async function suppress(workspaceId: string, values: string[], reason = "manual") {
  let added = 0
  for (const raw of values) {
    const value = clean(raw)
    if (!value.includes(".")) continue
    const type = value.includes("@") ? "email" : "domain"
    await db.suppression.upsert({ where: { workspaceId_type_value: { workspaceId, type, value } }, update: {}, create: { workspaceId, type, value, reason } })
    await db.lead.updateMany({
      where: { workspaceId, ...(type === "email" ? { email: value } : { OR: [{ domain: value }, { email: { endsWith: `@${value}` } }] }) },
      data: { status: "suppressed", nextTouchAt: null, replyDueAt: null },
    })
    added++
  }
  return added
}

export async function isSuppressed(workspaceId: string, email: string, domain = "") {
  const domains = [email.split("@")[1], domain].filter(Boolean)
  return Boolean(
    await db.suppression.findFirst({
      where: { workspaceId, OR: [{ type: "email", value: email.toLowerCase() }, { type: "domain", value: { in: domains } }] },
    })
  )
}

export const listSuppressions = (workspaceId: string, q = "") =>
  db.suppression.findMany({ where: { workspaceId, value: { contains: clean(q) } }, orderBy: { createdAt: "desc" }, take: 500 })

export const unsuppress = (workspaceId: string, id: string) => db.suppression.deleteMany({ where: { id, workspaceId } })
