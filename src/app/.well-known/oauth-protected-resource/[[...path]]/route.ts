import { CORS, preflight } from "@/platform/http"
import { oauth } from "@/modules/mcp"

export const dynamic = "force-dynamic"
export const OPTIONS = preflight
export const GET = () => Response.json(oauth.protectedResource(), { headers: CORS })
