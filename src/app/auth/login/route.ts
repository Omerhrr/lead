import { config } from "@/platform/config"
import { escapeHtml, htmlPage, sameOrigin } from "@/platform/http"
import { createLoginLink } from "@/modules/identity"
import { sendSystemMail } from "@/modules/mail"

const form = (next: string, note = "") =>
  htmlPage("Sign in", `${note}<form method="post" action="/auth/login"><input type="hidden" name="next" value="${escapeHtml(next)}">
<input type="email" name="email" placeholder="you@example.com" required autofocus><button>Email me a sign-in link</button></form>`)

export const GET = (req: Request) => form(new URL(req.url).searchParams.get("next") ?? "/")

export async function POST(req: Request) {
  if (!sameOrigin(req, config.appUrl)) return htmlPage("Blocked", "<p>That request came from another site.</p>", 403)
  const data = await req.formData()
  const email = String(data.get("email") ?? "").trim().toLowerCase()
  const next = String(data.get("next") ?? "/")
  try {
    const link = await createLoginLink(email, next)
    if (link) {
      const sent = await sendSystemMail(email, "Your Jidout sign-in link", `Sign in: ${link}\n\nThe link works once and expires in 15 minutes.`)
      if (!sent) {
        if (process.env.NODE_ENV === "production") return form(next, "<p>Email is not configured. Run <code>bun scripts/login-link.ts</code> on the server.</p>")
        return htmlPage("Sign-in link (development)", `<p><a href="${escapeHtml(link)}">Sign in</a></p>`)
      }
    }
    // the same answer whether or not the address is allowed
    return htmlPage("Check your email", `<p>If ${escapeHtml(email)} can sign in, a link is on its way.</p>`)
  } catch (e) {
    return form(next, `<p>${escapeHtml(e instanceof Error && e.message.length < 100 ? e.message : "Could not send the email. Check the mailbox settings.")}</p>`)
  }
}
