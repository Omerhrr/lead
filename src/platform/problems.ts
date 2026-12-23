// What is failing right now, so the person can be told. Also the worker's pulse.
import { db } from "./db"
import { config } from "./config"

export async function report(workspaceId: string, key: string, message: string) {
  const data = { message: message.slice(0, 300) }
  await db.problem.upsert({ where: { workspaceId_key: { workspaceId, key } }, update: data, create: { workspaceId, key, ...data } }).catch(() => {})
}

export async function clear(workspaceId: string, key: string) {
  await db.problem.deleteMany({ where: { workspaceId, key } }).catch(() => {})
}

const g = globalThis as { jidoutBeat?: number }
export const beat = () => void (g.jidoutBeat = Date.now())
export const workerStalled = () =>
  config.workerEnabled && g.jidoutBeat !== undefined && Date.now() - g.jidoutBeat > Math.max(15 * 60_000, config.workerMs * 5)
