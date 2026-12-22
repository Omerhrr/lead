import { fail } from "@/platform/http"
import { sessionActor } from "@/modules/identity"
import * as assistant from "@/modules/assistant"

export const maxDuration = 300
export async function GET(req: Request) {
  try {
    return Response.json(await assistant.history(await sessionActor(req)))
  } catch (e) {
    return fail(e)
  }
}
export async function POST(req: Request) {
  try {
    const actor = await sessionActor(req)
    const body = (await req.json()) as { message?: string; callId?: string; approve?: boolean; reset?: boolean }
    if (body.reset) {
      await assistant.reset(actor)
      return Response.json({ messages: [], pending: [] })
    }
    if (body.callId) return Response.json(await assistant.decide(actor, body.callId, body.approve === true))
    return Response.json(await assistant.say(actor, String(body.message ?? "")))
  } catch (e) {
    return fail(e)
  }
}
