import { config } from "@/platform/config"
import { CORS, bearer, preflight } from "@/platform/http"
import { actorForBearer, handleMcp } from "@/modules/mcp"

export const runtime = "nodejs"
export const maxDuration = 120
export const OPTIONS = preflight

async function handle(req: Request) {
  const token = bearer(req)
  const actor = token ? await actorForBearer(token) : null
  if (!actor) {
    return Response.json({ error: "unauthorized" }, {
      status: 401,
      headers: { ...CORS, "WWW-Authenticate": `Bearer resource_metadata="${config.appUrl}/.well-known/oauth-protected-resource/mcp", scope="read write"` },
    })
  }
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...CORS, Allow: "POST" } })
  const res = await handleMcp(req, actor)
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v)
  return res
}
export { handle as GET, handle as POST, handle as DELETE }
