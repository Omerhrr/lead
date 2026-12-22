import { CORS, preflight } from "@/platform/http"
import { oauth } from "@/modules/mcp"

export const OPTIONS = preflight
export async function POST(req: Request) {
  await oauth.revoke(new URLSearchParams(await req.text()).get("token") ?? "")
  return new Response(null, { status: 200, headers: CORS })
}
