import { config } from "@/platform/config"
import { escapeHtml, htmlPage, sameOrigin } from "@/platform/http"
import { SESSION_COOKIE, consumeLoginToken } from "@/modules/identity"

// a button, so that mail scanners opening the link do not use it up
export const GET = (req: Request) =>
  htmlPage("Finish signing in", `<form method="post" action="/auth/verify"><input type="hidden" name="token" value="${escapeHtml(new URL(req.url).searchParams.get("token") ?? "")}"><button>Sign in</button></form>`)

export async function POST(req: Request) {
  if (!sameOrigin(req, config.appUrl)) return htmlPage("Blocked", "<p>That request came from another site.</p>", 403)
  try {
    const { session, expiresAt, next } = await consumeLoginToken(String((await req.formData()).get("token") ?? ""))
    const secure = config.appUrl.startsWith("https://") ? "; Secure" : ""
    return new Response(null, {
      status: 303,
      headers: { Location: `${config.appUrl}${next}`, "Set-Cookie": `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Expires=${expiresAt.toUTCString()}${secure}` },
    })
  } catch (e) {
    return htmlPage("Could not sign in", `<p>${escapeHtml(e instanceof Error ? e.message : "Try again")}</p><p><a href="/auth/login">Get a new link</a></p>`, 401)
  }
}
