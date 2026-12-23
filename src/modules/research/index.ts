// Understand our own company: website, competitors, ideal customer profiles.
import { db } from "@/platform/db"
import { AppError } from "@/platform/errors"
import * as llm from "@/modules/llm"
import { readSite, search } from "./web"

export * from "./web"
export { render, canRender } from "./render"

export interface Research {
  website: string
  company: { summary: string; offer: string; proofPoints: string[] }
  competitors: Array<{ name: string; url: string; positioning: string }>
  icps: Array<{ name: string; targetRole: string; geography: string; companySize: string; problem: string; keywords: string; signals: string }>
  updatedAt: string
}

const ICP_KEYS = ["name", "targetRole", "geography", "companySize", "problem", "keywords", "signals"] as const

/** Make every field the type the screens and campaigns expect, including research saved earlier. */
export function tidyResearch(r: Research): Research {
  const list = <T>(v: T[] | undefined) => (Array.isArray(v) ? v : [])
  const text = <K extends string>(o: unknown, keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, llm.asText((o as Record<string, unknown> | undefined)?.[k])])) as Record<K, string>
  const proof: unknown = r.company?.proofPoints
  return {
    website: r.website,
    updatedAt: r.updatedAt,
    company: {
      ...text(r.company, ["summary", "offer"]),
      proofPoints: (Array.isArray(proof) ? proof : [proof]).map(llm.asText).filter(Boolean),
    },
    competitors: list(r.competitors).map((c) => text(c, ["name", "url", "positioning"])),
    icps: list(r.icps).map((i) => text(i, ICP_KEYS)),
  }
}

export async function researchCompany(workspaceId: string, website: string): Promise<Research> {
  const site = await readSite(workspaceId, website)
  if (!site) throw new AppError(`Could not read ${website}`)
  const profile = await llm.json<Research["company"] & { competitorQuery: string }>(
    workspaceId,
    'Describe this company using only what its pages say. Keys: summary, offer, proofPoints (array, only claims found on the pages), competitorQuery (a web search that would find its competitors).',
    site.text
  )
  const hits = (await search(workspaceId, llm.asText(profile.competitorQuery))).filter((h) => !h.url.includes(site.domain)).slice(0, 8)
  const market = await llm.json<Pick<Research, "competitors" | "icps">>(
    workspaceId,
    'Keys: competitors (up to 5 real companies from the search results only: name, url, positioning), icps (3 ideal customer profiles: name, targetRole, geography, companySize, problem, keywords, signals).',
    `Our company: ${JSON.stringify(profile)}\nSearch results:\n${hits.map((h) => `${h.title} | ${h.url} | ${h.snippet}`).join("\n")}`,
    2500
  )
  const result = tidyResearch({
    website: site.url,
    company: { summary: profile.summary, offer: profile.offer, proofPoints: profile.proofPoints },
    competitors: (market.competitors ?? []).filter((c) => hits.some((h) => h.url === c.url)),
    icps: market.icps ?? [],
    updatedAt: new Date().toISOString(),
  })
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  await db.workspace.update({
    where: { id: workspaceId },
    data: { research: JSON.stringify(result), website: site.url, offer: ws.offer || result.company.offer },
  })
  return result
}
