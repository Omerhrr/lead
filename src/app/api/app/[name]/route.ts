import { fail } from "@/platform/http"
import { sessionActor } from "@/modules/identity"
import { run } from "@/modules/tools"

export const maxDuration = 120
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    const actor = await sessionActor(req)
    return Response.json(await run((await params).name, await req.json(), actor, "app"))
  } catch (e) {
    return fail(e)
  }
}
