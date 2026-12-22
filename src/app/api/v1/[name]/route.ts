// Public API: POST /api/v1/<action> with an API key. GET lists the actions.
import { CORS, bearer, fail, preflight } from "@/platform/http"
import { actorForBearer } from "@/modules/mcp"
import { TOOLS, allowed, jsonSchema, run } from "@/modules/tools"

export const OPTIONS = preflight
export const maxDuration = 120

async function actor(req: Request) {
  const token = bearer(req)
  return token ? actorForBearer(token) : null
}
const denied = () => Response.json({ error: "Send an API key as a Bearer token" }, { status: 401, headers: CORS })

export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    const a = await actor(req)
    if (!a) return denied()
    const body = await req.text()
    return Response.json(await run((await params).name, body ? JSON.parse(body) : {}, a, "external"), { headers: CORS })
  } catch (e) {
    return e instanceof SyntaxError ? Response.json({ error: "Body must be JSON" }, { status: 400, headers: CORS }) : fail(e)
  }
}

export async function GET(req: Request) {
  const a = await actor(req)
  if (!a) return denied()
  return Response.json(TOOLS.filter((t) => allowed(t, a, "external")).map((t) => ({ name: t.name, description: t.description, input: jsonSchema(t) })), { headers: CORS })
}
