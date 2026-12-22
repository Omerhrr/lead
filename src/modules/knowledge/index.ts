// What the autopilot may answer from: typed facts, files, and businesses it has studied.
import { promises as fs } from "fs"
import path from "path"
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { newToken } from "@/platform/crypto"
import { AppError, notFound } from "@/platform/errors"
import * as llm from "@/modules/llm"
import { chunk, documentText } from "./read"
import { rank } from "./search"

export * from "./learn"

export const listFacts = (workspaceId: string) => db.replyFact.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } })
export const addFact = (workspaceId: string, question: string, answer: string) => db.replyFact.create({ data: { workspaceId, question, answer } })
export const removeFact = (workspaceId: string, id: string) => db.replyFact.deleteMany({ where: { id, workspaceId } })

const dir = () => path.resolve(config.dataDir, "files")

export async function addFile(workspaceId: string, input: { name: string; description: string; mime: string; data: Buffer }) {
  if (input.data.length > 5_000_000) throw new AppError("Files can be at most 5 MB")
  const token = newToken(18)
  await fs.mkdir(dir(), { recursive: true })
  await fs.writeFile(path.join(dir(), token), input.data)
  const text = (await documentText(input.name, input.mime, input.data)).slice(0, 200_000)
  await db.fileAsset.create({
    data: { workspaceId, token, name: input.name.slice(0, 150), description: input.description, mime: input.mime, size: input.data.length, text },
  })
}

export const listFiles = async (workspaceId: string) =>
  (await db.fileAsset.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" } })).map((f) => ({
    id: f.id, name: f.name, description: f.description, size: f.size, url: `${config.appUrl}/files/${f.token}`, readable: f.text.trim().length > 0,
  }))

export async function removeFile(workspaceId: string, id: string) {
  const f = await db.fileAsset.findFirst({ where: { id, workspaceId } })
  if (!f) throw notFound("File")
  await db.fileAsset.delete({ where: { id } })
  await fs.rm(path.join(dir(), f.token), { force: true })
}

export async function download(token: string) {
  const f = await db.fileAsset.findUnique({ where: { token } })
  if (!f) return null
  return { name: f.name, data: await fs.readFile(path.join(dir(), f.token)) }
}

interface Passage { text: string; url: string; from: string }

/**
 * Everything a reply may state as true, picking the passages that bear on the question.
 * A campaign with its own sources uses only those, so two businesses never get mixed.
 */
export async function context(workspaceId: string, about: { campaignId?: string | null; question?: string } = {}) {
  const own = about.campaignId ? await db.knowledgeSource.findMany({ where: { workspaceId, campaignId: about.campaignId } }) : []
  const sources = own.length ? own : await db.knowledgeSource.findMany({ where: { workspaceId, campaignId: null, status: { not: "failed" } } })
  const [ws, facts, files] = own.length
    ? [null, [], []]
    : await Promise.all([db.workspace.findUniqueOrThrow({ where: { id: workspaceId } }), listFacts(workspaceId), db.fileAsset.findMany({ where: { workspaceId } })])

  const chunks = await db.knowledgeChunk.findMany({ where: { sourceId: { in: sources.map((s) => s.id) } } })
  const passages: Passage[] = [
    ...chunks.map((c) => ({ text: c.text, url: c.url, from: sources.find((s) => s.id === c.sourceId)!.title })),
    ...files.flatMap((f) => chunk(f.text).map((text) => ({ text, url: `${config.appUrl}/files/${f.token}`, from: f.name }))),
  ]
  let picked: Passage[] = []
  if (about.question && passages.length) {
    // "how much is it?" must also find a page that says "pricing"
    const more = await llm
      .json<{ terms: string[] }>(workspaceId, "Give up to 12 single words likely to appear on a web page that answers this question, including synonyms. Key: terms.", about.question.slice(0, 2000), 200)
      .then((r) => (r.terms ?? []).join(" "))
      .catch(() => "")
    picked = rank(passages, `${about.question} ${more}`)
  }
  const text = [
    ws && `Company: ${ws.companyName}. ${ws.offer}`,
    ...facts.map((f) => `Q: ${f.question}\nA: ${f.answer}`),
    ...files.map((f) => `File "${f.name}" (${f.description}) can be shared as ${config.appUrl}/files/${f.token}`),
    ...sources.filter((s) => s.overview).map((s) => `About ${s.title}:\n${s.overview.slice(0, Math.floor(9000 / sources.length))}`),
    ...picked.map((p) => `From ${p.from}${p.url ? ` (${p.url})` : ""}:\n${p.text}`),
  ].filter(Boolean).join("\n\n").slice(0, 24_000)
  return { text, used: [...new Set(picked.map((p) => p.url || p.from))] }
}

/** Try a question the way the autopilot would answer it. */
export async function ask(workspaceId: string, question: string, campaignId?: string | null) {
  const k = await context(workspaceId, { campaignId, question })
  const r = await llm.json<{ answer: string; confident: boolean }>(
    workspaceId,
    "Answer a customer's question using only Knowledge. Plain text, under 90 words. Keys: answer, confident (false if Knowledge does not contain the answer; then say what is missing).",
    `Knowledge:\n${k.text}\n\nQuestion: ${question}`
  )
  return { answer: r.answer ?? "", confident: r.confident === true, sources: k.used }
}
