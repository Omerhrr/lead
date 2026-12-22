import { fail } from "@/platform/http"
import { sessionActor } from "@/modules/identity"

export async function GET(req: Request) {
  try {
    const { email, role, canWrite } = await sessionActor(req)
    return Response.json({ email, role, canWrite })
  } catch (e) {
    return fail(e)
  }
}
