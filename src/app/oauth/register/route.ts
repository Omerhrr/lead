import { CORS, preflight } from "@/platform/http"
import { oauth } from "@/modules/mcp"

export const OPTIONS = preflight
export async function POST(req: Request) {
  try {
    return Response.json(await oauth.register(await req.json()), { status: 201, headers: CORS })
  } catch (e) {
    const code = e instanceof oauth.OAuthError ? e.code : "invalid_client_metadata"
    return Response.json({ error: code, error_description: e instanceof Error ? e.message : "bad request" }, { status: 400, headers: CORS })
  }
}
