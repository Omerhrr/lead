// Real web search and page reading.
import { config } from "@/platform/config"
import { AppError } from "@/platform/errors"
import * as problems from "@/platform/problems"
import { render } from "./render"
import { safeFetch } from "@/platform/safe-fetch"
import * as billing from "@/modules/billing"

export interface SearchHit { title: string; url: string; snippet: string }

export const searchProvider = () =>
  config.search.serperKey ? "serper" : config.search.braveKey ? "brave" : config.search.searxngUrl ? "searxng" : null

export async function search(workspaceId: string, query: string, page = 1): Promise<SearchHit[]> {
  try {
    const hits = await ask(workspaceId, query, page)
    await problems.clear(workspaceId, "search")
    return hits
  } catch (e) {
    await problems.report(workspaceId, "search", `Web search is not working: ${e instanceof Error ? e.message : "error"}`)
    throw e
  }
}

async function ask(workspaceId: string, query: string, page: number): Promise<SearchHit[]> {
  const provider = searchProvider()
  if (!provider) throw new AppError("Set SEARXNG_URL, SERPER_API_KEY or BRAVE_API_KEY to search the web", 503)
  await billing.record(workspaceId, "search")
  const fail = (s: number) => new AppError(`Search provider ${provider} answered ${s}`, 502)
  const signal = AbortSignal.timeout(20_000)
  if (provider === "serper") {
    const res = await fetch("https://google.serper.dev/search", {
      method: "POST", signal, headers: { "X-API-KEY": config.search.serperKey, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, page }),
    })
    if (!res.ok) throw fail(res.status)
    return ((await res.json()).organic ?? []).map((r: any) => ({ title: r.title, url: r.link, snippet: r.snippet ?? "" }))
  }
  if (provider === "brave") {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&offset=${page - 1}`, {
      signal, headers: { "X-Subscription-Token": config.search.braveKey, Accept: "application/json" },
    })
    if (!res.ok) throw fail(res.status)
    return ((await res.json()).web?.results ?? []).map((r: any) => ({ title: r.title, url: r.url, snippet: r.description ?? "" }))
  }
  // our own SearXNG, so it is allowed to be on the private network
  const res = await fetch(`${config.search.searxngUrl}/search?format=json&pageno=${page}&q=${encodeURIComponent(query)}`, { signal })
  if (!res.ok) throw fail(res.status)
  const data = await res.json()
  if (!data.results?.length && data.unresponsive_engines?.length) {
    throw new AppError(`SearXNG engines are not answering (${data.unresponsive_engines.map((e: string[]) => e[0]).join(", ")}); try later or set SERPER_API_KEY`, 502)
  }
  return (data.results ?? []).map((r: any) => ({ title: r.title, url: r.url, snippet: r.content ?? "" }))
}

const decode = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")

export interface Page { url: string; text: string; emails: string[]; phones: string[]; links: string[]; linkedins: string[] }

/** Cloudflare hides addresses from plain readers as XOR-ed hex. */
function cfDecode(hex: string) {
  const key = parseInt(hex.slice(0, 2), 16)
  let out = ""
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key)
  return out
}

export function extract(html: string, url: string): Page {
  const hidden = [...html.matchAll(/(?:data-cfemail=["']|email-protection#)([0-9a-f]{6,})/gi)].map((m) => cfDecode(m[1]))
  const decoded = `${decode(html).replace(/%40/g, "@")} ${hidden.join(" ")}`
  const text = decoded
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h\d|tr|section)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim()
  const links: string[] = []
  for (const m of decoded.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try { links.push(new URL(m[1], url).href) } catch {}
  }
  const haystack = `${decoded}\n${text.replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@").replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, ".")}`
  const emails = [...new Set((haystack.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi) ?? []).map((e) => e.toLowerCase().replace(/^u003e|^%20/, "")))]
    .filter((e) => !/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(e) && !/@(example|sentry|wixpress|domain|email|yourdomain)\./.test(e))
  const phones = [...new Set([...decoded.matchAll(/href\s*=\s*["']tel:([^"']+)["']/gi)].map((m) => decodeURIComponent(m[1]).trim()))]
  return { url, text, emails, phones, links: [...new Set(links)], linkedins: [...new Set(links.filter((l) => /linkedin\.com\/(in|company)\//i.test(l)))] }
}

export async function readPage(workspaceId: string, url: string): Promise<Page | null> {
  try {
    const { res, text, url: final } = await safeFetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; Jidout/1.0)", Accept: "text/html" } })
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null
    await billing.record(workspaceId, "page")
    return extract(text, final)
  } catch {
    return null
  }
}

/** Home page plus the pages most likely to say who works there and how to reach them. */
export async function readSite(workspaceId: string, url: string, max = 6) {
  let start = await readPage(workspaceId, /^https?:/.test(url) ? url : `https://${url}`)
  if (!start) return null
  if (start.text.length < 250) {
    const html = await render(start.url)
    if (html) start = extract(html, start.url)
  }
  const host = new URL(start.url).host
  const interesting = start.links
    .filter((l) => { try { const u = new URL(l); return u.host === host && /contact|about|team|people|leadership|company|who-we-are|get-in-touch|reach|impressum|staff/i.test(u.pathname) } catch { return false } })
    // contact pages first: they are where addresses are
    .sort((a, b) => Number(/contact|touch|reach/i.test(b)) - Number(/contact|touch|reach/i.test(a)))
    .slice(0, max - 1)
  const pages = [start]
  for (const l of interesting) {
    const p = await readPage(workspaceId, l)
    if (p) pages.push(p)
  }
  // many sites build their menu with scripts, so try the usual addresses too
  if (!pages.some((p) => p.emails.length)) {
    for (const path of ["/contact", "/contact-us", "/about"]) {
      const guess = new URL(path, start.url).href
      if (pages.length >= max || interesting.includes(guess)) continue
      const p = await readPage(workspaceId, guess)
      if (p) pages.push(p)
    }
  }
  const all = (k: "emails" | "phones" | "linkedins") => [...new Set(pages.flatMap((p) => p[k]))]
  return {
    url: start.url,
    domain: new URL(start.url).hostname.replace(/^www\./, ""),
    emails: all("emails"),
    phones: all("phones"),
    linkedins: all("linkedins"),
    emailSources: Object.fromEntries(pages.flatMap((p) => p.emails.map((e) => [e, p.url]))) as Record<string, string>,
    text: pages.map((p) => `## ${p.url}\n${p.text.slice(0, 3500)}`).join("\n").slice(0, 12_000),
  }
}

export interface Listing { name: string; website: string; email: string; phone: string; url: string; kind: string }

/** Businesses on OpenStreetMap inside a named place that publish a website or email. */
export async function mapListings(workspaceId: string, place: string, tags: Array<[string, string]>, limit = 150): Promise<Listing[]> {
  if (!config.search.overpassUrl) return []
  const word = /^[a-z0-9_:-]{1,40}$/i
  const area = place.replace(/["\\\n\r]/g, "").slice(0, 60)
  const wanted = tags.filter(([k, v]) => word.test(k) && word.test(v)).slice(0, 4)
  if (!area || !wanted.length) return []
  const parts = wanted.flatMap(([k, v]) => ["website", "contact:website", "email", "contact:email"].map((c) => `nwr["${k}"="${v}"]["${c}"](area.a);`))
  const query = `[out:json][timeout:25];area["name"="${area}"]->.a;(${parts.join("")});out tags ${limit};`
  await billing.record(workspaceId, "search")
  const res = await fetch(config.search.overpassUrl, {
    method: "POST", signal: AbortSignal.timeout(30_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Jidout/1.0 (personal outreach tool)" },
    body: `data=${encodeURIComponent(query)}`,
  })
  if (!res.ok) throw new AppError(`Map listings answered ${res.status}`, 502)
  return ((await res.json()).elements ?? []).map((e: any) => ({
    name: e.tags?.name ?? "",
    website: e.tags?.website ?? e.tags?.["contact:website"] ?? "",
    email: String(e.tags?.email ?? e.tags?.["contact:email"] ?? "").split(";")[0].trim().toLowerCase(),
    phone: e.tags?.phone ?? e.tags?.["contact:phone"] ?? "",
    url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
    kind: wanted.map(([, v]) => v.replace(/_/g, " ")).join(", "),
  }))
}
