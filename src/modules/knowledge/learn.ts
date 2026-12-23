// Learn a business from its website or from text, in the background.
import { createHash } from "crypto"
import { db } from "@/platform/db"
import { AppError, notFound } from "@/platform/errors"
import * as llm from "@/modules/llm"
import { chunk, crawl, dedupe, type Doc } from "./read"

async function checkCampaign(workspaceId: string, campaignId?: string | null) {
  if (campaignId && !(await db.campaign.findFirst({ where: { id: campaignId, workspaceId } }))) throw notFound("Campaign")
}

export async function learnWebsite(workspaceId: string, input: { url: string; title?: string; campaignId?: string | null }) {
  if (!llm.isConfigured()) throw new AppError("Set DEEPSEEK_API_KEY so it can learn")
  await checkCampaign(workspaceId, input.campaignId)
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`)
  } catch {
    throw new AppError("That is not a website address")
  }
  const source = await db.knowledgeSource.create({
    data: { workspaceId, kind: "website", url: url.href, title: input.title || url.hostname.replace(/^www\./, ""), campaignId: input.campaignId || null, note: "Starting to read" },
  })
  void study(source.id)
  return source.id
}

export async function learnText(workspaceId: string, input: { title: string; text: string; campaignId?: string | null }) {
  await checkCampaign(workspaceId, input.campaignId)
  const source = await db.knowledgeSource.create({
    data: {
      workspaceId, kind: "text", title: input.title, campaignId: input.campaignId || null, status: "ready", learnedAt: new Date(),
      note: "Added by you", chunks: { create: chunk(input.text).map((text) => ({ text })) },
    },
  })
  return source.id
}

const g = globalThis as { jidoutStudying?: Set<string> }
const studying = (g.jidoutStudying ??= new Set())

/** Read the whole site, keep its passages, and note the facts worth always knowing. */
export async function study(sourceId: string) {
  if (studying.has(sourceId)) return
  studying.add(sourceId)
  try {
    const s = await db.knowledgeSource.findUnique({ where: { id: sourceId } })
    if (!s || s.kind !== "website") return
    const note = (data: object) => db.knowledgeSource.updateMany({ where: { id: sourceId }, data })
    try {
      const docs = dedupe(await crawl(s.url, (n) => note({ note: `Read ${n} pages` })))
      const size = docs.reduce((n, d) => n + d.text.length, 0)
      if (size < 200) throw new Error("Very little text could be read. The site may need JavaScript; paste the text or upload a document instead.")
      const contentHash = createHash("sha256").update(docs.map((d) => d.text).sort().join("\n")).digest("hex")
      // nothing changed since last time: no need to study it again
      if (s.learnedAt && contentHash === s.contentHash) {
        await note({ status: "ready", learnedAt: new Date(), checkedAt: new Date(), note: `Learned from ${docs.length} pages, unchanged` })
        return
      }
      await note({ note: `Studying ${docs.length} pages` })
      const overview = await digest(s.workspaceId, docs)
      // replace only once the new reading has worked
      await db.$transaction([
        db.knowledgeChunk.deleteMany({ where: { sourceId } }),
        db.knowledgeChunk.createMany({ data: docs.flatMap((d) => chunk(d.text).map((text) => ({ sourceId, url: d.url, text }))) }),
        db.knowledgeSource.update({ where: { id: sourceId }, data: { status: "ready", overview, contentHash, learnedAt: new Date(), checkedAt: new Date(), note: `Learned from ${docs.length} pages` } }),
      ])
    } catch (e) {
      const why = (e instanceof Error ? e.message : "Could not learn").slice(0, 300)
      // a failed re-read keeps what was learned before
      await note({ checkedAt: new Date() })
      await note(s.learnedAt ? { status: "ready", note: `Could not read again, keeping the earlier version. ${why}` } : { status: "failed", note: why })
    }
  } finally {
    studying.delete(sourceId)
  }
}

async function digest(workspaceId: string, docs: Doc[]) {
  const batches: string[] = []
  let current = ""
  for (const d of docs) {
    const piece = `## ${d.url}\n${d.text.slice(0, 6000)}\n`
    if (current && current.length + piece.length > 14_000) {
      batches.push(current)
      current = ""
    }
    current += piece
  }
  if (current) batches.push(current)
  const facts = new Set<string>()
  for (const batch of batches.slice(0, 8)) {
    const r = await llm.json<{ facts: string[] }>(
      workspaceId,
      "List the facts a customer might ask about, from these pages only: what the business does, products and services, prices, how to buy or book, places, opening hours, contacts, guarantees, delivery, refunds, who it serves. Keep exact figures. Key: facts (array of short sentences).",
      batch
    )
    for (const f of r.facts ?? []) if (typeof f === "string") facts.add(f.trim())
  }
  return [...facts].join("\n").slice(0, 7000)
}

export async function relearn(workspaceId: string, id: string) {
  const r = await db.knowledgeSource.updateMany({ where: { id, workspaceId, kind: "website" }, data: { status: "learning", note: "Reading again" } })
  if (!r.count) throw notFound("Website")
  void study(id)
}

export async function setRefresh(workspaceId: string, id: string, refreshDays: number) {
  const r = await db.knowledgeSource.updateMany({ where: { id, workspaceId, kind: "website" }, data: { refreshDays } })
  if (!r.count) throw notFound("Website")
}

/** Read again any website whose turn has come, one at a time. */
export async function refreshDue() {
  if (studying.size || !llm.isConfigured()) return
  const sites = await db.knowledgeSource.findMany({ where: { kind: "website", status: "ready", refreshDays: { gt: 0 } }, orderBy: { checkedAt: "asc" } })
  const due = sites.find((s) => Date.now() - (s.checkedAt ?? s.learnedAt ?? s.createdAt).getTime() >= s.refreshDays * 86_400_000)
  if (!due) return
  await db.knowledgeSource.update({ where: { id: due.id }, data: { status: "learning", note: "Checking for changes", checkedAt: new Date() } })
  void study(due.id)
}

/** Restart anything a server restart interrupted. */
export async function resumeLearning() {
  for (const s of await db.knowledgeSource.findMany({ where: { status: "learning" }, select: { id: true } })) void study(s.id)
}

export async function assignSource(workspaceId: string, id: string, campaignId: string | null) {
  await checkCampaign(workspaceId, campaignId)
  const r = await db.knowledgeSource.updateMany({ where: { id, workspaceId }, data: { campaignId } })
  if (!r.count) throw notFound("Source")
}

export async function removeSource(workspaceId: string, id: string) {
  const r = await db.knowledgeSource.deleteMany({ where: { id, workspaceId } })
  if (!r.count) throw notFound("Source")
}

export async function listSources(workspaceId: string) {
  const [rows, campaigns] = await Promise.all([
    db.knowledgeSource.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, include: { _count: { select: { chunks: true } } } }),
    db.campaign.findMany({ where: { workspaceId }, select: { id: true, name: true } }),
  ])
  return rows.map(({ overview: _o, _count, ...s }) => ({
    ...s, passages: _count.chunks,
    campaign: s.campaignId ? (campaigns.find((c) => c.id === s.campaignId)?.name ?? "A deleted campaign") : null,
  }))
}

export async function getSource(workspaceId: string, id: string) {
  const s = await db.knowledgeSource.findFirst({ where: { id, workspaceId }, include: { chunks: { select: { url: true } } } })
  if (!s) throw notFound("Source")
  const { chunks, ...rest } = s
  return { ...rest, pages: [...new Set(chunks.map((c) => c.url).filter(Boolean))] }
}
