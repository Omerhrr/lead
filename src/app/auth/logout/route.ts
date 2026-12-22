import { config } from "@/platform/config"
import { cookie, sameOrigin } from "@/platform/http"
import { SESSION_COOKIE, endSession } from "@/modules/identity"

export async function POST(req: Request) {
  if (!sameOrigin(req, config.appUrl)) return new Response(null, { status: 403 })
  await endSession(cookie(req, SESSION_COOKIE) ?? "")
  return new Response(null, { status: 303, headers: { Location: `${config.appUrl}/auth/login`, "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0` } })
}
