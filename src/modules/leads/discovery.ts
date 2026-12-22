// The lead finder. Four ways in: web search, companies named on list pages,
// OpenStreetMap business listings, and websites you paste. Every site goes
// through the same check, and every result is recorded in SiteCheck.
import { db } from "@/platform/db"
import { AppError } from "@/platform/errors"
import * as llm from "@/modules/llm"
import { mapListings, readPage, readSite, search, searchProvider } from "@/modules/research"
import { addLead } from "./store"
import type { Campaign } from "@prisma/client"

export interface Sources { web: boolean; lists: boolean; map: boolean }
type Via = "search" | "list" | "map" | "yours"
interface State {
  queries: Array<{ q: string; page: number }>
  used: string[]
  urls: Array<{ url: string; via: Via }>
  rounds: number
  checked: number
  errors: number
  sources: Sources
  mapDone?: boolean
}

// never a prospect and never worth reading
const SOCIAL = /(^|\.)(linkedin|facebook|instagram|twitter|x|youtube|tiktok|wikipedia|reddit|quora|pinterest|google|bing|apple|amazon|whatsapp|wa|t)\.[a-z.]{2,}$/
// hosts that list companies rather than being one: read them for names
const DIRECTORY = /(^|\.)(medium|crunchbase|glassdoor|indeed|yelp|clutch|g2|capterra|trustpilot|zoominfo|apollo|yellowpages|bloomberg|forbes|github|goodfirms|sortlist|businesslist|finelib|vconnect)\.[a-z.]{2,}$/
const LIST_TITLE = /\b(top\s*\d*|best|list of|directory|companies in|agencies in|firms in|\d{2,}\s)/i
const MAX_ROUNDS = 4

const host = (url: string) => new URL(url).hostname.replace(/^www\./, "")
const briefText = (c: Campaign) =>
  [`Offer: ${c.offer}`, `Problem: ${c.customerProblem}`, `Target role: ${c.targetRole}`, `Geography: ${c.targetGeography}`,
    `Company size: ${c.targetCompanySize}`, `Keywords: ${c.keywords}`, `Good signs: ${c.positiveCriteria}`,
    `Rule out: ${c.negativeCriteria}`, `Example clients: ${c.exampleClients}`].join("\n")

async function plan(c: Campaign, used: string[]) {
  const out = await llm.json<{ queries: string[] }>(
    c.workspaceId,
    'Write 8 different web search queries that find the websites of companies matching this brief (not job posts). Vary the niche, the wording and the city or district. Never repeat or lightly reword a used query. Key: queries.',
    `${briefText(c)}\n\nUsed queries:\n${used.join("\n") || "none"}`
  )
  return (out.queries ?? []).filter((q) => q && !used.includes(q)).map((q) => ({ q, page: 1 }))
}

// Both write only if nobody changed the queue meanwhile (a paste, a stop or a restart).
const save = (id: string, before: string, state: State, note: string) =>
  db.campaign.updateMany({ where: { id, sourcingTarget: { gt: 0 }, sourcingQueries: before }, data: { sourcingQueries: JSON.stringify(state), sourcingNote: note } })

const finish = (id: string, before: string, note: string) =>
  db.campaign.updateMany({ where: { id, sourcingQueries: before }, data: { sourcingTarget: 0, sourcingQueries: null, sourcingNote: note } })

export async function startSourcing(c: Campaign, count: number, sources: Sources = { web: true, lists: true, map: true }) {
  if (!searchProvider()) throw new AppError("No search provider is configured")
  if (!llm.isConfigured()) throw new AppError("Set DEEPSEEK_API_KEY to find leads")
  if (!sources.web && !sources.map) throw new AppError("Choose web search, map listings or both")
  const state: State = { queries: sources.web ? await plan(c, []) : [], used: [], urls: [], rounds: 1, checked: 0, errors: 0, sources }
  if (sources.web && !state.queries.length) throw new AppError("No search queries came back; try again", 502)
  const have = await db.lead.count({ where: { campaignId: c.id } })
  await db.campaign.update({ where: { id: c.id }, data: { sourcingTarget: have + count, sourcingQueries: JSON.stringify(state), sourcingNote: "Starting the search" } })
}

/** Check websites you already know about, even ones looked at before. */
export async function addWebsites(c: Campaign, websites: string[]) {
  if (!llm.isConfigured()) throw new AppError("Set DEEPSEEK_API_KEY to read websites")
  const urls = [...new Set(websites.map((w) => {
    try {
      const u = new URL(/^https?:\/\//i.test(w.trim()) ? w.trim() : `https://${w.trim()}`)
      return u.hostname.includes(".") ? u.origin : ""
    } catch {
      return ""
    }
  }).filter(Boolean))]
  if (!urls.length) throw new AppError("None of those look like website addresses")
  const running = c.sourcingTarget > 0 && c.sourcingQueries ? (JSON.parse(c.sourcingQueries) as State) : null
  const state: State = running ?? { queries: [], used: [], urls: [], rounds: MAX_ROUNDS, checked: 0, errors: 0, sources: { web: false, lists: false, map: false } }
  state.urls.unshift(...urls.map((url) => ({ url, via: "yours" as const })))
  await db.siteCheck.deleteMany({ where: { campaignId: c.id, domain: { in: urls.map(host) } } })
  const have = await db.lead.count({ where: { campaignId: c.id } })
  await db.campaign.update({
    where: { id: c.id },
    data: { sourcingTarget: Math.max(c.sourcingTarget, have + urls.length * 2), sourcingQueries: JSON.stringify(state), sourcingNote: `Reading ${urls.length} websites` },
  })
  return urls.length
}

export async function stopSourcing(campaignId: string) {
  const n = await db.lead.count({ where: { campaignId } })
  await db.campaign.updateMany({ where: { id: campaignId, sourcingTarget: { gt: 0 } }, data: { sourcingTarget: 0, sourcingQueries: null, sourcingNote: `Stopped. ${n} leads in this campaign.` } })
}

const g = globalThis as { jidoutSourcing?: Set<string> }
const running = (g.jidoutSourcing ??= new Set())

/** Step until the search is finished or stopped. Safe to call repeatedly. */
export async function runSourcing(campaignId: string) {
  if (running.has(campaignId)) return
  running.add(campaignId)
  try {
    while ((await sourcingStep(campaignId)) === "more") {}
  } finally {
    running.delete(campaignId)
  }
}

export async function sourcingStep(campaignId: string, batch = 4): Promise<"more" | "done"> {
  const c = await db.campaign.findUnique({ where: { id: campaignId } })
  if (!c?.sourcingTarget || !c.sourcingQueries) return "done"
  const before = c.sourcingQueries
  const state = JSON.parse(before) as State
  const count = () => db.lead.count({ where: { campaignId } })
  const end = async (note: string) => {
    // if the queue changed under us, go round again and read it afresh
    return (await finish(campaignId, before, note)).count ? ("done" as const) : ("more" as const)
  }
  try {
    const have = await count()
    if (have >= c.sourcingTarget) return await end(`Done. ${have} leads in this campaign.`)
    // a ceiling on pages read and AI calls for one request
    if (state.checked >= (c.sourcingTarget - have) * 8 + 60) return await end(`Stopped after ${state.checked} websites. ${have} leads so far; try a broader brief.`)

    if (state.urls.length) {
      const next = state.urls.splice(0, batch)
      const results = await Promise.allSettled(next.map((n) => considerSite(c, n.url, n.via)))
      state.checked += next.length
      const failed = results.filter((r) => r.status === "rejected")
      state.errors = failed.length === next.length ? state.errors + 1 : 0
      if (state.errors >= 2) throw (failed[0] as PromiseRejectedResult).reason
    } else if (state.sources.map && !state.mapDone) {
      state.mapDone = true
      await fromMap(c, state).catch((e) => console.error("[leads] map listings:", e.message))
    } else if (state.sources.web && state.queries.length) {
      await fromSearch(c, state)
    } else if (state.sources.web && state.rounds < MAX_ROUNDS) {
      state.rounds++
      // deeper pages of the best queries, then new wording
      const deeper = state.used.slice(0, 3).map((q) => ({ q, page: state.rounds }))
      state.queries = [...(await plan(c, state.used)), ...deeper]
      if (!state.queries.length) state.rounds = MAX_ROUNDS
    } else {
      return await end(`Searched everything. ${have} leads in this campaign; add keywords or places for more.`)
    }
    await save(campaignId, before, state, `Looked at ${state.checked} websites, ${await count()} leads so far`)
    return "more"
  } catch (e) {
    return await end(`Stopped: ${e instanceof Error ? e.message : "error"}`)
  }
}

async function unseen(campaignId: string, state: State, url: string) {
  const domain = host(url)
  return !state.urls.some((u) => host(u.url) === domain) && !(await db.siteCheck.findUnique({ where: { campaignId_domain: { campaignId, domain } } }))
}

async function fromSearch(c: Campaign, state: State) {
  const { q, page } = state.queries.shift()!
  if (!state.used.includes(q)) state.used.push(q)
  let hits
  try {
    hits = await search(c.workspaceId, q, page)
    state.errors = 0
  } catch (e) {
    if (++state.errors >= 3) throw e
    return
  }
  for (const hit of hits) {
    let domain: string
    try { domain = host(hit.url) } catch { continue }
    if (SOCIAL.test(domain)) continue
    const isList = DIRECTORY.test(domain) || LIST_TITLE.test(hit.title)
    if (isList && state.sources.lists) await fromList(c, state, hit.url)
    if (!DIRECTORY.test(domain) && !LIST_TITLE.test(hit.title) && (await unseen(c.id, state, hit.url))) {
      state.urls.push({ url: new URL(hit.url).origin, via: "search" })
    }
  }
}

/** A "top 20 firms" page: follow the companies it links to. */
async function fromList(c: Campaign, state: State, url: string) {
  const page = await readPage(c.workspaceId, url)
  if (!page) return
  const own = host(page.url)
  const found = new Set<string>()
  for (const link of page.links) {
    if (found.size >= 25) break
    try {
      const domain = host(link)
      if (domain === own || found.has(domain) || !/^https?:/.test(link) || SOCIAL.test(domain) || DIRECTORY.test(domain)) continue
      found.add(domain)
      if (await unseen(c.id, state, link)) state.urls.push({ url: new URL(link).origin, via: "list" })
    } catch {}
  }
}

async function fromMap(c: Campaign, state: State) {
  if (!c.targetGeography) return
  const ask = await llm.json<{ place: string; tags: Array<[string, string]> }>(
    c.workspaceId,
    'Would the companies in this brief be listed on OpenStreetMap as physical premises? Keys: place (one city or state name exactly as on the map, from the geography; empty string if unclear), tags (up to 4 [key, value] pairs such as ["amenity","dentist"] or ["office","estate_agent"]; empty array if they are not premises).',
    briefText(c)
  )
  if (!ask.place || !ask.tags?.length) return
  const listings = await mapListings(c.workspaceId, ask.place, ask.tags)
  for (const l of listings) {
    if (l.website) {
      const url = /^https?:/i.test(l.website) ? l.website : `https://${l.website}`
      try {
        if (!SOCIAL.test(host(url)) && (await unseen(c.id, state, url))) state.urls.push({ url: new URL(url).origin, via: "map" })
      } catch {}
    } else if (l.email && l.name) {
      await addLead(c, {
        email: l.email, company: l.name, phone: l.phone, country: ask.place, score: 55, source: "map", sourceUrl: l.url,
        facts: `${l.name} is listed on OpenStreetMap as ${l.kind} in ${ask.place}.`,
      })
    }
  }
}

/** Addresses at this domain that other pages publish. */
async function elsewhere(c: Campaign, domain: string) {
  const found: Record<string, string> = {}
  const mine = (text: string) => (text.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/g) ?? []).filter((e) => e.endsWith(`@${domain}`))
  const hits = await search(c.workspaceId, `"@${domain}" email contact`).catch(() => [])
  let read = 0
  for (const hit of hits.slice(0, 6)) {
    for (const e of mine(hit.snippet)) found[e] ??= hit.url
    if (!Object.keys(found).length && read < 2 && !hit.url.includes(domain)) {
      read++
      const page = await readPage(c.workspaceId, hit.url)
      for (const e of page?.emails ?? []) if (e.endsWith(`@${domain}`)) found[e] ??= hit.url
    }
  }
  return found
}

async function considerSite(c: Campaign, url: string, via: Via) {
  const domain = host(url)
  const record = (outcome: string, note = "") =>
    db.siteCheck.upsert({
      where: { campaignId_domain: { campaignId: c.id, domain } },
      update: { outcome, note },
      create: { campaignId: c.id, domain, url, outcome, note: note.slice(0, 300), via },
    })
  // already looked at (a batch can repeat if the queue was changed while it ran)
  if (via !== "yours" && (await db.siteCheck.findUnique({ where: { campaignId_domain: { campaignId: c.id, domain } } }))) return
  const site = (await readSite(c.workspaceId, url)) ?? (url.startsWith("https:") ? await readSite(c.workspaceId, url.replace("https:", "http:")) : null)
  if (!site) return void (await record("unreachable"))
  if (await db.lead.findFirst({ where: { workspaceId: c.workspaceId, domain: site.domain } })) return void (await record("known", "Already a lead"))

  const sources = { ...site.emailSources }
  if (!site.emails.length && searchProvider()) Object.assign(sources, await elsewhere(c, site.domain))
  const addresses = Object.keys(sources).slice(0, 25)
  if (!addresses.length) return void (await record("no_email", site.phones[0] ? `Phone: ${site.phones[0]}` : "No published address found"))

  const found = await llm.json<{
    fit: number; reason: string; company: string; country: string; facts: string
    contacts: Array<{ email: string; name: string; title: string }>
  }>(
    c.workspaceId,
    'Is this company a prospect for the brief? Keys: fit (0-100; under 50 if it is a directory, publisher, competitor or matches a rule-out), reason (one short sentence), company, country, facts (2-3 specific true things from the pages that a salesperson could mention), contacts (from the listed addresses only, best first, at most 2: email, name and title only if the pages clearly tie them to that address, else empty strings).',
    `Brief:\n${briefText(c)}\n\nAddresses published for this company: ${addresses.join(", ")}\n\nPages:\n${site.text}`
  )
  // one you pasted yourself is kept unless it clearly does not fit
  if (!(found.fit >= (via === "yours" ? 25 : 50))) return void (await record("not_fit", llm.asText(found.reason) || `Fit ${found.fit}`))
  let added = 0
  for (const contact of (found.contacts ?? []).slice(0, 2)) {
    const email = contact.email?.toLowerCase()
    if (!addresses.includes(email)) continue // never an address the model made up
    const result = await addLead(c, {
      email, name: llm.asText(contact.name), title: llm.asText(contact.title), company: llm.asText(found.company) || site.domain,
      domain: site.domain, phone: site.phones[0] ?? "", linkedinUrl: site.linkedins[0] ?? "", country: llm.asText(found.country),
      facts: llm.asText(found.facts), score: Math.min(100, Math.round(found.fit)), source: "web", sourceUrl: sources[email],
    })
    if (result === "added") added++
  }
  await record(added ? "added" : "no_email", added ? `${added} contact${added > 1 ? "s" : ""}` : "No usable address")
}

export async function checkedSites(campaignId: string, outcome?: string) {
  const [items, groups] = await Promise.all([
    db.siteCheck.findMany({ where: { campaignId, ...(outcome ? { outcome } : {}) }, orderBy: { createdAt: "desc" }, take: 200 }),
    db.siteCheck.groupBy({ by: ["outcome"], where: { campaignId }, _count: true }),
  ])
  return { counts: Object.fromEntries(groups.map((g) => [g.outcome, g._count])), items }
}
