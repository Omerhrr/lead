import { escapeHtml, htmlPage } from "@/platform/http"
import { unsubscribe } from "@/modules/outreach"

type Ctx = { params: Promise<{ token: string }> }

// GET only asks, so link scanners cannot unsubscribe anyone
export async function GET(_req: Request, { params }: Ctx) {
  return htmlPage("Stop these emails?", `<form method="post" action="/u/${escapeHtml((await params).token)}"><button>Unsubscribe me</button></form>`)
}
// also the one-click target mail apps post to
export async function POST(_req: Request, { params }: Ctx) {
  const ok = await unsubscribe((await params).token)
  return ok ? htmlPage("You're unsubscribed", "<p>We won't email you again.</p>") : htmlPage("Link not recognised", "<p>Reply to the email with “unsubscribe” instead.</p>", 404)
}
