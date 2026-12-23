// A small OAuth 2.1 authorization server for MCP clients: discovery, dynamic
// registration and client metadata documents, code + PKCE, rotating refresh tokens.
import { createHash } from "crypto"
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { newToken, sha256 } from "@/platform/crypto"
import { safeFetch } from "@/platform/safe-fetch"
import { actorFor, type Actor } from "@/modules/identity"

export const resourceUrl = () => `${config.appUrl}/mcp`
export const SCOPES = ["read", "write"]

export const protectedResource = () => ({
  resource: resourceUrl(), authorization_servers: [config.appUrl], scopes_supported: SCOPES, bearer_methods_supported: ["header"],
})

export const serverMetadata = () => ({
  issuer: config.appUrl,
  authorization_endpoint: `${config.appUrl}/oauth/authorize`,
  token_endpoint: `${config.appUrl}/oauth/token`,
  registration_endpoint: `${config.appUrl}/oauth/register`,
  revocation_endpoint: `${config.appUrl}/oauth/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  scopes_supported: SCOPES,
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
})

export class OAuthError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"]

export function validRedirect(uri: string) {
  try {
    const u = new URL(uri)
    if (u.hash) return false
    if (u.protocol === "https:") return true
    if (u.protocol === "http:") return LOOPBACK.includes(u.hostname)
    return !["javascript:", "data:", "file:", "vbscript:", "blob:"].includes(u.protocol)
  } catch {
    return false
  }
}

export function redirectMatches(registered: string[], uri: string) {
  if (registered.includes(uri)) return true
  // native apps pick a random loopback port each time
  const u = new URL(uri)
  return u.protocol === "http:" && LOOPBACK.includes(u.hostname) &&
    registered.some((r) => { const x = new URL(r); return x.protocol === "http:" && x.hostname === u.hostname && x.pathname === u.pathname })
}

export async function register(body: { client_name?: string; redirect_uris?: string[] }) {
  const uris = body.redirect_uris ?? []
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https or loopback addresses")
  if ((await db.oAuthClient.count({ where: { createdAt: { gte: new Date(Date.now() - 3600_000) } } })) >= 60) {
    throw new OAuthError("temporarily_unavailable", "Too many registrations; try later")
  }
  const client = await db.oAuthClient.create({ data: { id: newToken(18), name: String(body.client_name || "MCP client").slice(0, 80), redirectUris: JSON.stringify(uris) } })
  return {
    client_id: client.id, client_name: client.name, redirect_uris: uris, token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
  }
}

export async function findClient(clientId: string) {
  if (clientId.startsWith("https://")) {
    // client ID metadata document: the id is the address of its description
    const { res, text } = await safeFetch(clientId, {}, { timeoutMs: 5000, maxBytes: 20_000 }).catch(() => ({ res: null, text: "" }))
    if (!res?.ok) return null
    try {
      const doc = JSON.parse(text) as { client_id?: string; client_name?: string; redirect_uris?: string[] }
      if (doc.client_id !== clientId || !doc.redirect_uris?.every(validRedirect)) return null
      return { id: clientId, name: String(doc.client_name || new URL(clientId).host).slice(0, 80), redirectUris: doc.redirect_uris }
    } catch {
      return null
    }
  }
  const c = await db.oAuthClient.findUnique({ where: { id: clientId } })
  return c && { id: c.id, name: c.name, redirectUris: JSON.parse(c.redirectUris) as string[] }
}

export async function createCode(actor: Actor, input: { clientId: string; redirectUri: string; challenge: string; scope: string }) {
  const code = newToken()
  await db.oAuthCode.create({
    data: { hash: sha256(code), userId: actor.userId, workspaceId: actor.workspaceId, expiresAt: new Date(Date.now() + 5 * 60_000), ...input },
  })
  return code
}

async function issue(grant: { family: string; clientId: string; userId: string; workspaceId: string; scope: string }) {
  const access = `jdat_${newToken()}`
  const refresh = `jdrt_${newToken()}`
  await db.oAuthToken.createMany({
    data: [
      { ...grant, kind: "access", hash: sha256(access), expiresAt: new Date(Date.now() + 3600_000) },
      { ...grant, kind: "refresh", hash: sha256(refresh), expiresAt: new Date(Date.now() + 90 * 86_400_000) },
    ],
  })
  return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: grant.scope }
}

const revokeFamily = (family: string) => db.oAuthToken.updateMany({ where: { family }, data: { revokedAt: new Date() } })

export async function token(form: URLSearchParams) {
  const resource = form.get("resource")
  if (resource && resource.replace(/\/$/, "") !== resourceUrl()) throw new OAuthError("invalid_target", "Unknown resource")
  if (form.get("grant_type") === "authorization_code") {
    const hash = sha256(form.get("code") ?? "")
    const code = await db.oAuthCode.findUnique({ where: { hash } })
    if (!code || code.expiresAt < new Date()) throw new OAuthError("invalid_grant", "Code is invalid or expired")
    const claimed = await db.oAuthCode.updateMany({ where: { hash, usedAt: null }, data: { usedAt: new Date() } })
    if (!claimed.count) {
      await revokeFamily(code.id) // a replayed code ends everything it granted
      throw new OAuthError("invalid_grant", "Code was already used")
    }
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url")
    if (code.clientId !== form.get("client_id") || code.redirectUri !== form.get("redirect_uri") || code.challenge !== challenge) {
      throw new OAuthError("invalid_grant", "Code does not match this request")
    }
    return issue({ family: code.id, clientId: code.clientId, userId: code.userId, workspaceId: code.workspaceId, scope: code.scope })
  }
  if (form.get("grant_type") === "refresh_token") {
    const hash = sha256(form.get("refresh_token") ?? "")
    const old = await db.oAuthToken.findUnique({ where: { hash } })
    if (!old || old.kind !== "refresh" || old.clientId !== form.get("client_id") || old.expiresAt < new Date()) {
      throw new OAuthError("invalid_grant", "Refresh token is invalid")
    }
    const claimed = await db.oAuthToken.updateMany({ where: { hash, revokedAt: null }, data: { revokedAt: new Date() } })
    if (!claimed.count) {
      await revokeFamily(old.family)
      throw new OAuthError("invalid_grant", "Refresh token was already used")
    }
    return issue({ family: old.family, clientId: old.clientId, userId: old.userId, workspaceId: old.workspaceId, scope: old.scope })
  }
  throw new OAuthError("unsupported_grant_type", "Unsupported grant type")
}

export async function revoke(raw: string) {
  const t = await db.oAuthToken.findUnique({ where: { hash: sha256(raw) } })
  if (t) await revokeFamily(t.family)
}

export async function actorForAccessToken(raw: string): Promise<Actor | null> {
  const t = await db.oAuthToken.findUnique({ where: { hash: sha256(raw) } })
  if (!t || t.kind !== "access" || t.revokedAt || t.expiresAt < new Date()) return null
  const actor = await actorFor(t.userId, t.workspaceId)
  const write = t.scope.split(" ").includes("write")
  return actor && { ...actor, canWrite: actor.canWrite && write, full: write }
}
