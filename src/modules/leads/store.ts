// Adding, finding, editing, deleting and exporting leads.
import { db } from "@/platform/db"
import { newToken } from "@/platform/crypto"
import { AppError, notFound } from "@/platform/errors"
import { emit } from "@/platform/events"
import { readSite } from "@/modules/research"
import { verifyEmail } from "./verify"
import { parseLeadCsv, toCsv } from "./csv"
import { isSuppressed, suppress } from "./suppression"
import type { Prisma } from "@prisma/client"

export interface NewLead {
  email: string
  name?: string
  title?: string
  company?: string
  domain?: string
  phone?: string
  linkedinUrl?: string
  country?: string
  facts?: string
  score?: number
  source: "web" | "csv" | "manual" | "map"
  sourceUrl?: string
}

export async function addLead(campaign: { id: string; workspaceId: string }, input: NewLead) {
  const email = input.email.trim().toLowerCase()
  const domain = input.domain || email.split("@")[1] || ""
  if (await isSuppressed(campaign.workspaceId, email, domain)) return "suppressed" as const
  if (await db.lead.findFirst({ where: { workspaceId: campaign.workspaceId, email } })) return "duplicate" as const
  const check = await verifyEmail(email)
  if (check.status === "invalid") return "invalid" as const
  let lead
  try {
    lead = await db.lead.create({
      data: {
        ...input, email, domain, workspaceId: campaign.workspaceId, campaignId: campaign.id,
        verifyStatus: check.status, verifyReason: check.reason, unsubToken: newToken(18),
      },
    })
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return "duplicate" as const // two sites named the same person
    throw e
  }
  await emit(campaign.workspaceId, "lead.created", { id: lead.id, email, company: lead.company, campaignId: campaign.id })
  return "added" as const
}

export async function importCsv(campaign: { id: string; workspaceId: string }, text: string) {
  const rows = parseLeadCsv(text)
  if (rows.length > 2000) throw new AppError("Import at most 2000 rows at a time")
  const result = { added: 0, duplicate: 0, suppressed: 0, invalid: 0 }
  for (const r of rows) {
    result[r.email ? await addLead(campaign, { ...r, source: "csv", score: 70 }) : "invalid"]++
  }
  return result
}

/** Public contact details published on one company's website. */
export async function enrich(workspaceId: string, website: string) {
  const site = await readSite(workspaceId, website)
  if (!site) throw new AppError(`Could not read ${website}`)
  const emails = await Promise.all(site.emails.slice(0, 20).map(async (email) => ({ email, foundOn: site.emailSources[email], ...(await verifyEmail(email)) })))
  return { domain: site.domain, emails, phones: site.phones.slice(0, 10), linkedin: site.linkedins.slice(0, 10) }
}

// ---------- finding ----------

export interface Filter {
  campaignId?: string
  status?: string
  stage?: string
  verifyStatus?: string
  q?: string
}
export type Sort = "score" | "newest" | "company"

const where = (workspaceId: string, f: Filter): Prisma.LeadWhereInput => ({
  workspaceId,
  ...(f.campaignId ? { campaignId: f.campaignId } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.stage ? { stage: f.stage } : {}),
  ...(f.verifyStatus ? { verifyStatus: f.verifyStatus } : {}),
  ...(f.q ? { OR: ["email", "name", "company", "domain", "title", "country"].map((k) => ({ [k]: { contains: f.q } })) } : {}),
})

const ORDER: Record<Sort, Prisma.LeadOrderByWithRelationInput[]> = {
  score: [{ score: "desc" }, { createdAt: "desc" }, { id: "asc" }],
  newest: [{ createdAt: "desc" }, { id: "asc" }],
  company: [{ company: "asc" }, { id: "asc" }],
}

export async function searchLeads(workspaceId: string, f: Filter & { page?: number; pageSize?: number; sort?: Sort }) {
  const pageSize = Math.min(f.pageSize ?? 50, 200)
  const total = await db.lead.count({ where: where(workspaceId, f) })
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(f.page ?? 1, 1), pages)
  const leads = await db.lead.findMany({
    where: where(workspaceId, f),
    orderBy: ORDER[f.sort ?? "score"],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true, campaignId: true, email: true, name: true, title: true, company: true, domain: true, phone: true, country: true,
      linkedinUrl: true, source: true, sourceUrl: true, facts: true, score: true, verifyStatus: true, verifyReason: true, status: true, stage: true,
      isHot: true, touchCount: true, nextTouchAt: true, draftSubject: true, draftBody: true, lastError: true, createdAt: true,
      campaign: { select: { name: true } },
    },
  })
  return { total, page, pages, pageSize, leads }
}

/** The ids chosen, either listed or "everything matching this filter". */
export async function pick(workspaceId: string, ids?: string[], filter?: Filter) {
  if (!ids?.length && !filter) throw new AppError("Choose some leads first")
  const rows = await db.lead.findMany({
    where: ids?.length ? { workspaceId, id: { in: ids } } : where(workspaceId, filter!),
    select: { id: true },
  })
  return rows.map((r) => r.id)
}

const chunks = <T>(all: T[], n = 500) => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, (i + 1) * n))

export async function review(workspaceId: string, ids: string[], status: "approved" | "rejected") {
  let count = 0
  for (const part of chunks(ids)) {
    const r = await db.lead.updateMany({
      where: { workspaceId, id: { in: part }, status: { not: "suppressed" } },
      data: { status, ...(status === "rejected" ? { nextTouchAt: null } : {}) },
    })
    count += r.count
  }
  return count
}

export async function getLead(workspaceId: string, id: string) {
  const lead = await db.lead.findFirst({ where: { id, workspaceId }, include: { messages: { orderBy: { createdAt: "asc" } }, campaign: { select: { name: true } } } })
  if (!lead) throw notFound("Lead")
  const { unsubToken: _t, ...rest } = lead
  return rest
}

// ---------- editing and deleting ----------

export interface LeadEdit {
  email?: string; name?: string; title?: string; company?: string; domain?: string
  phone?: string; linkedinUrl?: string; country?: string; facts?: string
}

export async function updateLead(workspaceId: string, id: string, edit: LeadEdit) {
  const lead = await db.lead.findFirst({ where: { id, workspaceId } })
  if (!lead) throw notFound("Lead")
  const data: Prisma.LeadUpdateInput = { ...edit }
  const email = edit.email?.trim().toLowerCase()
  if (email && email !== lead.email) {
    if (lead.touchCount > 0 && lead.stage !== "bounced") throw new AppError("You have already emailed this address. Add the new one as a separate lead.")
    if (await isSuppressed(workspaceId, email, edit.domain ?? "")) throw new AppError("That address is on the do-not-contact list")
    if (await db.lead.findFirst({ where: { workspaceId, email, id: { not: id } } })) throw new AppError("Another lead already uses that address")
    const check = await verifyEmail(email)
    if (check.status === "invalid") throw new AppError(`That address will not work: ${check.reason}`)
    Object.assign(data, { email, verifyStatus: check.status, verifyReason: check.reason, domain: edit.domain || email.split("@")[1] })
    // a corrected address after a bounce starts again, and needs approving again
    if (lead.stage === "bounced") Object.assign(data, { stage: null, status: "new", touchCount: 0, nextTouchAt: null, lastError: null })
  } else delete data.email
  // the unsent draft was written from the old details
  const personal = (["email", "name", "title", "company", "facts"] as const).some((k) => edit[k] !== undefined && edit[k] !== lead[k])
  if (personal && (lead.touchCount === 0 || lead.stage === "bounced")) Object.assign(data, { draftSubject: "", draftBody: "" })
  await db.lead.update({ where: { id }, data })
}

/**
 * Remove leads and their messages. By default people you have already emailed
 * also go on the do-not-contact list, so a later search cannot email them again.
 */
export async function deleteLeads(workspaceId: string, ids: string[], blockContacted = true) {
  let deleted = 0
  let blocked = 0
  for (const part of chunks(ids)) {
    const rows = await db.lead.findMany({ where: { workspaceId, id: { in: part } }, select: { id: true, email: true, touchCount: true } })
    const found = rows.map((r) => r.id)
    if (blockContacted) {
      const contacted = rows.filter((r) => r.touchCount > 0).map((r) => r.email)
      if (contacted.length) blocked += await suppress(workspaceId, contacted, "deleted after being emailed")
    }
    await db.task.deleteMany({ where: { workspaceId, leadId: { in: found } } })
    await db.meeting.deleteMany({ where: { workspaceId, leadId: { in: found } } })
    deleted += (await db.lead.deleteMany({ where: { workspaceId, id: { in: found } } })).count
  }
  return { deleted, blocked }
}

export const MAX_EXPORT = 20_000

export async function exportCsv(workspaceId: string, filter: Filter, ids?: string[]) {
  const include = { campaign: { select: { name: true } } }
  const load = async () => {
    if (!ids?.length) return db.lead.findMany({ where: where(workspaceId, filter), orderBy: ORDER.score, take: MAX_EXPORT, include })
    const parts = await Promise.all(chunks(ids).map((part) => db.lead.findMany({ where: { workspaceId, id: { in: part } }, orderBy: ORDER.score, include })))
    return parts.flat()
  }
  const rows = await load()
  const head = ["email", "name", "title", "company", "website", "phone", "linkedin url", "country", "notes", "campaign", "score", "email check", "status", "stage", "emails sent", "source", "source url", "added"]
  const csv = toCsv([head, ...rows.map((l) => [
    l.email, l.name, l.title, l.company, l.domain, l.phone, l.linkedinUrl, l.country, l.facts, l.campaign.name, String(l.score), l.verifyReason,
    l.status, l.stage ?? "", String(l.touchCount), l.source, l.sourceUrl, l.createdAt.toISOString().slice(0, 10),
  ])])
  return { filename: `jidout-leads-${new Date().toISOString().slice(0, 10)}.csv`, count: rows.length, csv }
}
