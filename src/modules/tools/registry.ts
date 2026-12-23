// One list of actions. The screens, REST API, MCP server and in-app assistant
// all go through run(), so permissions and validation are identical everywhere.
import { z } from "zod"
import { AppError } from "@/platform/errors"
import { audit, isAdmin, type Actor } from "@/modules/identity"

export interface Tool {
  name: string
  title: string
  description: string
  input: z.ZodType
  /** changes something */
  write: boolean
  /** sends mail, deletes, or is hard to undo: the assistant asks first */
  confirm?: boolean
  admin?: boolean
  /** fetches an address or query chosen by the caller, so data could leave through it */
  outbound?: boolean
  /** returns text written by strangers */
  untrusted?: boolean
  /** carries secrets or account control: screens and signed-in AI apps (actor.full), not API keys or the in-app assistant */
  appOnly?: boolean
  run: (actor: Actor, args: any) => Promise<unknown>
}

export function tool<S extends z.ZodType>(t: Omit<Tool, "input" | "run"> & { input: S; run: (actor: Actor, args: z.infer<S>) => Promise<unknown> }): Tool {
  return t as Tool
}

export const jsonSchema = (t: Tool) => {
  const { $schema: _s, ...schema } = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>
  return schema
}

export type Surface = "app" | "external"

export function allowed(t: Tool, actor: Actor, surface: Surface) {
  if (surface === "external" && t.appOnly && !actor.full) return false
  if (t.write && !actor.canWrite) return false
  if (t.admin && !isAdmin(actor)) return false
  return true
}

export async function runTool(tools: Tool[], name: string, args: unknown, actor: Actor, surface: Surface) {
  const t = tools.find((x) => x.name === name)
  if (!t || (surface === "external" && t.appOnly && !actor.full)) throw new AppError(`Unknown action ${name}`, 404)
  if (!allowed(t, actor, surface)) throw new AppError("You do not have permission to do that", 403)
  const parsed = t.input.safeParse(args ?? {})
  if (!parsed.success) throw new AppError(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "))
  const result = await t.run(actor, parsed.data)
  if (t.write) await audit(actor.workspaceId, actor.email, `tool.${name}`)
  return result ?? { ok: true }
}
