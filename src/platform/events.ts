// Modules announce what happened; others (webhooks) listen. Keeps them decoupled.
export type EventName =
  | "lead.created" | "email.sent" | "reply.received" | "lead.interested"
  | "lead.unsubscribed" | "email.bounced" | "meeting.booked" | "campaign.paused" | "task.created"

export const EVENT_NAMES: EventName[] = ["lead.created", "email.sent", "reply.received", "lead.interested", "lead.unsubscribed", "email.bounced", "meeting.booked", "campaign.paused", "task.created"]

type Listener = (workspaceId: string, event: EventName, data: unknown) => Promise<void>
const g = globalThis as { jidoutListeners?: Map<string, Listener> }
const listeners = (g.jidoutListeners ??= new Map())

export const subscribe = (key: string, fn: Listener) => void listeners.set(key, fn)

export async function emit(workspaceId: string, event: EventName, data: unknown) {
  for (const fn of listeners.values()) await fn(workspaceId, event, data).catch((e) => console.error("[events]", e))
}
