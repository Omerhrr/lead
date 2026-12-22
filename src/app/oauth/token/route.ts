import { CORS, preflight } from "@/platform/http"
import { oauth } from "@/modules/mcp"

export const OPTIONS = preflight
export async function POST(req: Request) {
  const headers = { ...CORS, "Cache-Control": "no-store" }
  try {
    return Response.json(await oauth.token(new URLSearchParams(await req.text())), { headers })
  } catch (e) {
    if (!(e instanceof oauth.OAuthError)) console.error(e)
    const code = e instanceof oauth.OAuthError ? e.code : "server_error"
    return Response.json({ error: code, error_description: e instanceof Error ? e.message : "" }, { status: code === "server_error" ? 500 : 400, headers })
  }
}
