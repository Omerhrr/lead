// Sign-in, sessions, workspaces, team, API keys, audit.
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { AppError, notFound } from "@/platform/errors"
import { newToken, sha256 } from "@/platform/crypto"

export type Role = "owner" | "admin" | "member" | "viewer"
export interface Actor {
  userId: string
  email: string
  workspaceId: string
  role: Role
  /** read-only API keys and OAuth grants narrow this */
  canWrite: boolean
  /** an AI app the person signed in to themselves may use account tools too */
  full?: boolean
}
export const isAdmin = (a: Actor) => a.role === "owner" || a.role === "admin"

export const SESSION_COOKIE = "jidout_session"
export const SESSION_DAYS = 30

export async function audit(workspaceId: string, actor: string, action: string, detail = "") {
  await db.auditEvent.create({ data: { workspaceId, actor, action, detail: detail.slice(0, 500) } })
}

export async function mayRegister(email: string) {
  if (config.signup === "open") return true
  if (await db.user.findUnique({ where: { email } })) return true
  if (await db.invite.findFirst({ where: { email } })) return true
  if (config.ownerEmail) return email === config.ownerEmail
  return (await db.user.count()) === 0 // first person on a fresh install
}

const safeNext = (next: string) => (next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/")

/** Returns the link to email, or null when this address may not sign in. */
export async function createLoginLink(email: string, next = "/") {
  email = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError("Enter a valid email address")
  const recent = await db.loginToken.count({ where: { email, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } } })
  if (recent >= 5) throw new AppError("Too many sign-in links; wait a few minutes", 429)
  if (!(await mayRegister(email))) return null
  const raw = newToken()
  await db.loginToken.create({ data: { email, hash: sha256(raw), next: safeNext(next), expiresAt: new Date(Date.now() + 15 * 60_000) } })
  return `${config.appUrl}/auth/verify?token=${raw}`
}

export async function consumeLoginToken(raw: string) {
  const hash = sha256(raw)
  const claimed = await db.loginToken.updateMany({ where: { hash, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } })
  if (claimed.count !== 1) throw new AppError("This sign-in link has expired or was already used", 401)
  const token = await db.loginToken.findUniqueOrThrow({ where: { hash } })
  const user = await db.user.upsert({ where: { email: token.email }, update: {}, create: { email: token.email, name: token.email.split("@")[0] } })

  const invites = await db.invite.findMany({ where: { email: user.email } })
  for (const i of invites) {
    await db.membership.upsert({
      where: { userId_workspaceId: { userId: user.id, workspaceId: i.workspaceId } },
      update: {},
      create: { userId: user.id, workspaceId: i.workspaceId, role: i.role },
    })
    await db.invite.delete({ where: { id: i.id } })
    await audit(i.workspaceId, user.email, "team.joined", i.role)
  }
  if (!(await db.membership.findFirst({ where: { userId: user.id } }))) {
    // closed installs have one workspace: never create a second one by accident
    if (config.signup !== "open" && (await db.workspace.count()) > 0) throw new AppError("You are not a member of this workspace", 403)
    const ws = await db.workspace.create({ data: { name: "My workspace" } })
    await db.membership.create({ data: { userId: user.id, workspaceId: ws.id, role: "owner" } })
  }
  const session = newToken()
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000)
  await db.session.create({ data: { userId: user.id, hash: sha256(session), expiresAt } })
  return { session, expiresAt, next: token.next }
}

export async function actorFor(userId: string, workspaceId?: string): Promise<Actor | null> {
  const m = await db.membership.findFirst({
    where: { userId, ...(workspaceId ? { workspaceId } : {}) },
    orderBy: { createdAt: "asc" },
    include: { user: true },
  })
  if (!m) return null
  return { userId, email: m.user.email, workspaceId: m.workspaceId, role: m.role as Role, canWrite: m.role !== "viewer" }
}

export async function actorForSession(raw: string | undefined) {
  if (!raw) return null
  const s = await db.session.findUnique({ where: { hash: sha256(raw) } })
  return s && s.expiresAt > new Date() ? actorFor(s.userId) : null
}

export async function endSession(raw: string) {
  await db.session.deleteMany({ where: { hash: sha256(raw) } })
}

// ---------- team ----------

export async function team(workspaceId: string) {
  const members = await db.membership.findMany({ where: { workspaceId }, include: { user: true }, orderBy: { createdAt: "asc" } })
  return {
    members: members.map((m) => ({ id: m.id, email: m.user.email, name: m.user.name, role: m.role })),
    invites: await db.invite.findMany({ where: { workspaceId }, select: { id: true, email: true, role: true } }),
  }
}

export async function invite(actor: Actor, email: string, role: Role) {
  email = email.trim().toLowerCase()
  await db.invite.upsert({
    where: { workspaceId_email: { workspaceId: actor.workspaceId, email } },
    update: { role },
    create: { workspaceId: actor.workspaceId, email, role },
  })
  await audit(actor.workspaceId, actor.email, "team.invited", `${email} as ${role}`)
}

export async function removeMember(actor: Actor, id: string) {
  const invited = await db.invite.deleteMany({ where: { id, workspaceId: actor.workspaceId } })
  if (invited.count) return
  const m = await db.membership.findFirst({ where: { id, workspaceId: actor.workspaceId }, include: { user: true } })
  if (!m) throw notFound("Member")
  if (m.role === "owner") throw new AppError("The owner cannot be removed")
  await db.membership.delete({ where: { id } })
  await db.session.deleteMany({ where: { userId: m.userId } })
  await db.apiKey.updateMany({ where: { userId: m.userId, workspaceId: actor.workspaceId }, data: { revokedAt: new Date() } })
  await db.oAuthToken.updateMany({ where: { userId: m.userId, workspaceId: actor.workspaceId }, data: { revokedAt: new Date() } })
  await audit(actor.workspaceId, actor.email, "team.removed", m.user.email)
}

// ---------- API keys ----------

export async function createApiKey(actor: Actor, name: string, scope: "read" | "write") {
  const key = `jd_${newToken(24)}`
  await db.apiKey.create({
    data: { workspaceId: actor.workspaceId, userId: actor.userId, name, scope, prefix: key.slice(0, 9), hash: sha256(key) },
  })
  await audit(actor.workspaceId, actor.email, "apikey.created", `${name} (${scope})`)
  return key
}

export const listApiKeys = (workspaceId: string) =>
  db.apiKey.findMany({
    where: { workspaceId, revokedAt: null },
    select: { id: true, name: true, prefix: true, scope: true, lastUsedAt: true, createdAt: true },
  })

export async function revokeApiKey(actor: Actor, id: string) {
  await db.apiKey.updateMany({ where: { id, workspaceId: actor.workspaceId }, data: { revokedAt: new Date() } })
  await audit(actor.workspaceId, actor.email, "apikey.revoked", id)
}

export async function actorForApiKey(raw: string): Promise<Actor | null> {
  const k = await db.apiKey.findUnique({ where: { hash: sha256(raw) } })
  if (!k || k.revokedAt) return null
  await db.apiKey.update({ where: { id: k.id }, data: { lastUsedAt: new Date() } })
  const actor = await actorFor(k.userId, k.workspaceId)
  return actor && { ...actor, canWrite: actor.canWrite && k.scope === "write" }
}

export { sessionActor } from "./http"
