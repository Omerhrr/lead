// The consent screen Claude or ChatGPT sends the person to.
import { config } from "@/platform/config"
import { cookie, escapeHtml, htmlPage, sameOrigin } from "@/platform/http"
import { SESSION_COOKIE, actorForSession } from "@/modules/identity"
import { oauth } from "@/modules/mcp"

const FIELDS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"]

async function read(params: URLSearchParams) {
  const client = await oauth.findClient(params.get("client_id") ?? "")
  const redirectUri = params.get("redirect_uri") ?? ""
  // never redirect to an address the client did not register
  if (!client || !oauth.validRedirect(redirectUri) || !oauth.redirectMatches(client.redirectUris, redirectUri)) return null
  return { client, redirectUri }
}

function back(redirectUri: string, params: Record<string, string | null>) {
  const url = new URL(redirectUri)
  for (const [k, v] of Object.entries({ ...params, iss: config.appUrl })) if (v) url.searchParams.set(k, v)
  return new Response(null, { status: 303, headers: { Location: url.href } })
}

function invalid(params: URLSearchParams, redirectUri: string) {
  const resource = params.get("resource")?.replace(/\/$/, "")
  const error =
    params.get("response_type") !== "code" ? "unsupported_response_type"
    : !params.get("code_challenge") || params.get("code_challenge_method") !== "S256" ? "invalid_request"
    : resource && resource !== oauth.resourceUrl() ? "invalid_target"
    : null
  return error && back(redirectUri, { error, state: params.get("state") })
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const found = await read(url.searchParams)
  if (!found) return htmlPage("This connection request is not valid", "<p>Start again from the app you were connecting.</p>", 400)
  const bad = invalid(url.searchParams, found.redirectUri)
  if (bad) return bad
  const actor = await actorForSession(cookie(req, SESSION_COOKIE))
  if (!actor) {
    return new Response(null, { status: 303, headers: { Location: `${config.appUrl}/auth/login?next=${encodeURIComponent(`/oauth/authorize${url.search}`)}` } })
  }
  const hidden = FIELDS.map((f) => `<input type="hidden" name="${f}" value="${escapeHtml(url.searchParams.get(f) ?? "")}">`).join("")
  const host = new URL(found.redirectUri).host || new URL(found.redirectUri).protocol
  return htmlPage(
    `Connect ${found.client.name}?`,
    `<p>It will act in Jidout as <b>${escapeHtml(actor.email)}</b>. You will be sent back to <b>${escapeHtml(host)}</b>; only continue if you started this.</p>
<form method="post" action="/oauth/authorize">${hidden}
<label><input type="checkbox" name="allow_write" checked style="width:auto"> Allow changes, including sending email</label>
<button name="decision" value="allow">Allow</button><button class="alt" name="decision" value="deny">Cancel</button></form>`
  )
}

export async function POST(req: Request) {
  if (!sameOrigin(req, config.appUrl)) return htmlPage("Blocked", "<p>That request came from another site.</p>", 403)
  const form = new URLSearchParams(await req.text())
  const found = await read(form)
  const actor = await actorForSession(cookie(req, SESSION_COOKIE))
  if (!found || !actor) return htmlPage("This connection request has expired", "<p>Start again.</p>", 400)
  const bad = invalid(form, found.redirectUri)
  if (bad) return bad
  if (form.get("decision") !== "allow") return back(found.redirectUri, { error: "access_denied", state: form.get("state") })
  const scope = form.get("allow_write") && actor.canWrite ? "read write" : "read"
  const code = await oauth.createCode(actor, { clientId: found.client.id, redirectUri: found.redirectUri, challenge: form.get("code_challenge")!, scope })
  return back(found.redirectUri, { code, state: form.get("state") })
}
