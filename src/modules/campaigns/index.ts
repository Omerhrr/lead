// Campaign settings, message variants and AI-written emails for each lead.
import { db } from "@/platform/db"
import { AppError, notFound } from "@/platform/errors"
import { emit } from "@/platform/events"
import { isValidTimeZone } from "@/platform/time"
import * as llm from "@/modules/llm"
import type { Campaign, Lead, Workspace } from "@prisma/client"

export async function getCampaign(workspaceId: string, id: string) {
  const c = await db.campaign.findFirst({ where: { id, workspaceId }, include: { variants: true } })
  if (!c) throw notFound("Campaign")
  return c
}

const BRIEF_KEYS = ["offer", "customerProblem", "targetRole", "targetGeography", "targetCompanySize", "positiveCriteria", "negativeCriteria", "exampleClients", "keywords", "instructions", "followupInstructions", "language"] as const

export type CampaignInput = Partial<Omit<Campaign, "id" | "workspaceId" | "status" | "createdAt" | "updatedAt">>

export async function createCampaign(workspaceId: string, input: CampaignInput & { name: string; offer: string; customerProblem: string; targetRole: string }) {
  check(input)
  return db.campaign.create({
    data: { ...input, workspaceId, variants: { create: { label: "A", angle: "Lead with the problem and one specific fact about them." } } },
  })
}

function check(input: CampaignInput) {
  if (input.timezone && !isValidTimeZone(input.timezone)) throw new AppError("Unknown timezone")
  if (input.workStart !== undefined && input.workEnd !== undefined && input.workStart >= input.workEnd) throw new AppError("Sending hours must end after they start")
}

export async function updateCampaign(workspaceId: string, id: string, input: CampaignInput) {
  const before = await getCampaign(workspaceId, id)
  check({ workStart: before.workStart, workEnd: before.workEnd, ...input })
  await db.campaign.update({ where: { id }, data: input })
  // a changed brief makes unsent drafts stale, so they are written again
  if (BRIEF_KEYS.some((k) => input[k] !== undefined && input[k] !== before[k])) {
    await db.lead.updateMany({ where: { campaignId: id, touchCount: 0 }, data: { draftSubject: "", draftBody: "" } })
  }
}

export async function addVariant(workspaceId: string, campaignId: string, angle: string) {
  const c = await getCampaign(workspaceId, campaignId)
  if (c.variants.length >= 4) throw new AppError("A campaign can test at most four angles")
  const label = [..."ABCD"].find((l) => !c.variants.some((v) => v.label === l))!
  await db.variant.create({ data: { campaignId, label, angle } })
}

export async function setStatus(workspaceId: string, id: string, status: "sending" | "paused" | "archived", reason?: string) {
  const c = await getCampaign(workspaceId, id)
  if (status === "sending") {
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
    const missing = [
      !ws.senderName && "your name (Settings)",
      !ws.postalAddress && "a postal address (Settings)",
      !(await db.mailbox.findFirst({ where: { workspaceId, status: "active" } })) && "an active mailbox",
      !llm.isConfigured() && "DEEPSEEK_API_KEY",
      !(await db.lead.findFirst({ where: { campaignId: id, status: "approved" } })) && "at least one approved lead",
    ].filter(Boolean)
    if (missing.length) throw new AppError(`Before sending, add ${missing.join(", ")}`)
  }
  await db.campaign.update({ where: { id }, data: { status, pauseReason: status === "paused" ? reason ?? null : null } })
  if (status === "paused") await emit(workspaceId, "campaign.paused", { id, name: c.name, reason })
}

const WRITER = `You write short, plain B2B emails that sound like one person writing to another.
Rules: under 90 words; no hype, no "I hope this finds you well", no placeholders or brackets; use only facts given to you and never invent results, clients or numbers; one soft question at the end; plain text; do not add a signature.
Keys: subject (under 8 words), body (starting with a greeting).`

/** The email for one lead at one step of the sequence. */
export async function writeTouch(
  c: Campaign & { variants: Array<{ id: string; angle: string }> },
  ws: Workspace,
  lead: Lead,
  touch: number,
  earlier: string[] = []
) {
  const angle = c.variants.find((v) => v.id === lead.variantId)?.angle ?? c.variants[0]?.angle ?? ""
  const data = [
    `Sender: ${ws.senderName}, ${ws.senderTitle} at ${ws.companyName}`,
    `Offer: ${c.offer}`, `Problem it solves: ${c.customerProblem}`, `Language: ${c.language}`,
    c.instructions && `Sender instructions: ${c.instructions}`,
    `Recipient: ${lead.name || "(name unknown)"} ${lead.title} at ${lead.company}`,
    `Facts about them: ${lead.facts || "(none; do not pretend to know any)"}`,
    touch === 0 ? `Angle: ${angle}` : `This is follow-up ${touch}. ${c.followupInstructions || "Add one new useful point; do not guilt them."}\nAlready sent:\n${earlier.join("\n---\n")}`,
  ].filter(Boolean).join("\n")
  const mail = await llm.json<{ subject: string; body: string }>(c.workspaceId, WRITER, data)
  if (!mail.subject || !mail.body) throw new AppError("The AI returned an empty email", 502)
  return { subject: mail.subject.trim().slice(0, 150), body: `${mail.body.trim()}\n\n${ws.senderName}` }
}

/** Write first emails in advance so they can be read and edited before sending. */
export async function draft(workspaceId: string, campaignId: string, limit = 10) {
  const c = await getCampaign(workspaceId, campaignId)
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  const leads = await db.lead.findMany({ where: { campaignId, touchCount: 0, draftBody: "", status: { in: ["new", "approved"] } }, orderBy: { score: "desc" }, take: limit })
  for (const lead of leads) {
    const variantId = lead.variantId ?? pickVariant(c.variants)
    const mail = await writeTouch(c, ws, { ...lead, variantId }, 0)
    await db.lead.update({ where: { id: lead.id }, data: { variantId, draftSubject: mail.subject, draftBody: mail.body } })
  }
  return leads.length
}

export function pickVariant(variants: Array<{ id: string; active: boolean }>) {
  const live = variants.filter((v) => v.active)
  return live.length ? live[Math.floor(Math.random() * live.length)].id : null
}

export async function updateVariant(workspaceId: string, variantId: string, input: { angle?: string; active?: boolean }) {
  const v = await db.variant.findFirst({ where: { id: variantId, campaign: { workspaceId } }, include: { campaign: { include: { variants: true } } } })
  if (!v) throw notFound("Angle")
  if (input.active === false && !v.campaign.variants.some((x) => x.id !== v.id && x.active)) throw new AppError("Keep at least one angle in use")
  await db.variant.update({ where: { id: v.id }, data: input })
  // unsent drafts written with the old wording are written again
  if (input.angle !== undefined && input.angle !== v.angle) {
    await db.lead.updateMany({ where: { campaignId: v.campaignId, variantId: v.id, touchCount: 0 }, data: { draftSubject: "", draftBody: "" } })
  }
}

export async function removeVariant(workspaceId: string, variantId: string) {
  const v = await db.variant.findFirst({ where: { id: variantId, campaign: { workspaceId } }, include: { campaign: { include: { variants: true } } } })
  if (!v) throw notFound("Angle")
  if (v.campaign.variants.length < 2) throw new AppError("A campaign needs at least one angle. Edit this one instead.")
  if (!v.campaign.variants.some((x) => x.id !== v.id && x.active)) throw new AppError("Keep at least one angle in use")
  if (await db.lead.findFirst({ where: { variantId: v.id, touchCount: { gt: 0 } } })) throw new AppError("This angle has already been sent. Retire it instead, to keep its results.")
  await db.lead.updateMany({ where: { variantId: v.id }, data: { variantId: null, draftSubject: "", draftBody: "" } })
  await db.variant.delete({ where: { id: v.id } })
}

export async function restore(workspaceId: string, id: string) {
  const r = await db.campaign.updateMany({ where: { id, workspaceId, status: "archived" }, data: { status: "paused", pauseReason: null } })
  if (!r.count) throw notFound("Archived campaign")
}

export interface Brief {
  name: string; targetRole: string; offer: string; customerProblem: string; targetGeography: string; targetCompanySize: string
  keywords: string; exampleClients: string; positiveCriteria: string; negativeCriteria: string; instructions: string; followupInstructions: string; language: string
}

const PLANNER = `You plan a B2B email outreach campaign for our company, using only the material given.
Never invent clients, prices, results or features. Fill every key with a plain string:
name (short campaign name), targetRole (job titles to write to), offer (what we offer, two sentences), customerProblem (the problem it solves for this audience),
targetGeography, targetCompanySize, keywords (industries and search words, comma separated), exampleClients (only clients the material names, else empty),
positiveCriteria (visible signs a company is a good fit), negativeCriteria (who to leave out, including competitors and obvious misfits),
instructions (how the first email should sound and what to lead with), followupInstructions (what each follow-up adds), language.`

/** A complete brief written from our research, ready to be read and changed. Nothing is saved. */
export async function generateBrief(workspaceId: string, input: { audience?: string; notes?: string }): Promise<Brief> {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  const [facts, sources] = await Promise.all([
    db.replyFact.findMany({ where: { workspaceId }, take: 30 }),
    db.knowledgeSource.findMany({ where: { workspaceId, campaignId: null, status: "ready" } }),
  ])
  if (!ws.research && !ws.offer && !sources.length && !input.notes) throw new AppError("Research your company first, or describe what you sell and who it is for")
  const material = [
    `Our company: ${ws.companyName}. ${ws.offer}`,
    ws.research && `Research: ${ws.research.slice(0, 7000)}`,
    ...sources.map((s) => `About ${s.title}:\n${s.overview.slice(0, 2500)}`),
    ...facts.map((f) => `Q: ${f.question} A: ${f.answer}`),
    input.audience && `Write the campaign for this audience: ${input.audience}`,
    input.notes && `Wishes from the person: ${input.notes}`,
  ].filter(Boolean).join("\n\n").slice(0, 16_000)
  const r = await llm.json<Record<keyof Brief, unknown>>(workspaceId, PLANNER, material, 2000)
  const keys = ["name", "targetRole", "offer", "customerProblem", "targetGeography", "targetCompanySize", "keywords", "exampleClients", "positiveCriteria", "negativeCriteria", "instructions", "followupInstructions", "language"] as const
  const brief = Object.fromEntries(keys.map((k) => [k, llm.asText(r[k]).slice(0, 3900)])) as unknown as Brief
  if (!brief.offer || !brief.targetRole) throw new AppError("The AI did not return a usable plan; try again", 502)
  return { ...brief, name: brief.name || input.audience || "New campaign", customerProblem: brief.customerProblem || brief.offer, language: brief.language || "English" }
}
