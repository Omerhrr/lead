// session check for the screens' own API calls
import { cookie, sameOrigin } from "@/platform/http"
import { config } from "@/platform/config"
import { AppError } from "@/platform/errors"
import { SESSION_COOKIE, actorForSession } from "."

export async function sessionActor(req: Request) {
  if (req.method !== "GET") {
    // JSON bodies cannot be sent cross-site without a preflight we never grant
    if (!sameOrigin(req, config.appUrl) || !req.headers.get("content-type")?.startsWith("application/json")) throw new AppError("Blocked", 403)
  }
  const actor = await actorForSession(cookie(req, SESSION_COOKIE))
  if (!actor) throw new AppError("Not signed in", 401)
  return actor
}
