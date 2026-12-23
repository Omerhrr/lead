// Turning websites and documents into plain text.
import { execFile } from "child_process"
import { mkdtemp, readdir, rm, writeFile } from "fs/promises"
import { tmpdir } from "os"
import path from "path"
import { promisify } from "util"
import { safeFetch } from "@/platform/safe-fetch"
import { extract, render } from "@/modules/research"

export interface Doc { url: string; text: string }

const AGENT = "Mozilla/5.0 (compatible; Jidout/1.0)"
export const MAX_PAGES = 60
const SKIP = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|zip|rar|gz|mp4|mp3|avi|mov|woff2?|ttf|exe|apk|dmg)$/i
const NOISE = /\/(cart|checkout|login|signin|sign-up|register|account|wp-admin|wp-json|feed|tag|author)(\/|$)/i
// read these first if a site is bigger than the limit
const KEY = /pric|plan|fee|cost|service|product|about|faq|question|contact|feature|solution|polic|term|shipping|return|refund|hour|location|team|how/i

const run = promisify(execFile)
const OCR_PAGES = 30

/** A scanned PDF is pictures of text: turn each page into an image and read it. */
async function ocr(data: Buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), "ocr-"))
  try {
    await writeFile(path.join(dir, "in.pdf"), data)
    await run("pdftoppm", ["-r", "150", "-gray", "-png", "-f", "1", "-l", String(OCR_PAGES), path.join(dir, "in.pdf"), path.join(dir, "page")], { timeout: 120_000 })
    let out = ""
    for (const f of (await readdir(dir)).filter((f) => f.endsWith(".png")).sort()) {
      const { stdout } = await run("tesseract", [path.join(dir, f), "stdout"], { timeout: 60_000, maxBuffer: 5_000_000 })
      out += `${stdout}\n`
    }
    return out
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function documentText(name: string, mime: string, data: Buffer): Promise<string> {
  try {
    if (/pdf/i.test(mime) || /\.pdf$/i.test(name)) {
      const { extractText, getDocumentProxy } = await import("unpdf")
      const { text } = await extractText(await getDocumentProxy(new Uint8Array(data)), { mergePages: true })
      if (text.trim().length >= 50) return text
      return (await ocr(data).catch((e) => { console.error("[ocr]", e.message); return "" })) || text
    }
    if (/wordprocessingml/i.test(mime) || /\.docx$/i.test(name)) {
      const mammoth = await import("mammoth")
      return (await mammoth.extractRawText({ buffer: data })).value
    }
    if (/^text\/|json|csv|markdown/i.test(mime) || /\.(txt|md|csv)$/i.test(name)) return data.toString("utf8")
  } catch {
    return "" // damaged or protected: it can still be shared, just not read
  }
  return ""
}

async function get(url: string) {
  try {
    const r = await safeFetch(url, { headers: { "User-Agent": AGENT } }, { timeoutMs: 15_000, maxBytes: 4_000_000 })
    return r.res.ok ? { ...r, type: r.res.headers.get("content-type") ?? "" } : null
  } catch {
    return null
  }
}

/** Paths the site asks all crawlers to leave alone. */
async function disallowed(origin: string) {
  const r = await get(`${origin}/robots.txt`)
  if (!r || /html/i.test(r.type)) return []
  const out: string[] = []
  let ours = false
  for (const line of r.text.split("\n")) {
    const [key, ...rest] = line.split("#")[0].split(":")
    const value = rest.join(":").trim()
    if (/^user-agent$/i.test(key.trim())) ours = value === "*"
    else if (ours && /^disallow$/i.test(key.trim()) && value) out.push(value.split("*")[0])
  }
  return out
}

async function sitemap(url: string, depth = 0): Promise<string[]> {
  const r = await get(url)
  if (!r) return []
  const locs = [...r.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]\s]+)/gi)].map((m) => m[1].replace(/&amp;/g, "&"))
  if (!/<sitemapindex/i.test(r.text) || depth) return locs
  const inner = await Promise.all(locs.slice(0, 5).map((l) => sitemap(l, 1)))
  return inner.flat()
}

/** Every readable page of one website, up to the limit. */
export async function crawl(start: string, onProgress: (n: number) => unknown = () => {}): Promise<Doc[]> {
  const first = (await get(start)) ?? (start.startsWith("https:") ? await get(start.replace("https:", "http:")) : null)
  if (!first) return []
  const home = new URL(first.url)
  const bare = (h: string) => h.replace(/^www\./, "")
  const blocked = await disallowed(home.origin)
  const seen = new Set<string>()
  const queue: string[] = []
  const add = (raw: string) => {
    try {
      const u = new URL(raw)
      u.hash = ""
      u.search = ""
      const key = u.pathname.replace(/\/$/, "")
      if (bare(u.host) !== bare(home.host) || seen.has(key) || SKIP.test(u.pathname) || NOISE.test(u.pathname)) return
      if (blocked.some((p) => u.pathname.startsWith(p))) return
      seen.add(key)
      queue.push(u.href)
    } catch {}
  }
  add(first.url)
  for (const u of (await sitemap(`${home.origin}/sitemap.xml`)).slice(0, 500)) add(u)

  const docs: Doc[] = []
  let tried = 0
  while (queue.length && docs.length < MAX_PAGES && tried < MAX_PAGES * 2) {
    queue.sort((a, b) => Number(KEY.test(b)) - Number(KEY.test(a)))
    const batch = queue.splice(0, Math.min(4, MAX_PAGES - docs.length))
    tried += batch.length
    const got = await Promise.all(batch.map(get))
    for (const r of got) {
      if (!r || bare(new URL(r.url).host) !== bare(home.host)) continue // redirected elsewhere
      if (/pdf/i.test(r.type)) docs.push({ url: r.url, text: await documentText("page.pdf", r.type, r.bytes) })
      else if (/html/i.test(r.type)) {
        let page = extract(r.text, r.url)
        if (page.text.length < 250 && /<script/i.test(r.text)) {
          const html = await render(r.url)
          if (html) page = extract(html, r.url)
        }
        docs.push({ url: r.url, text: page.text })
        page.links.forEach(add)
      }
    }
    await onProgress(docs.length)
  }
  return docs
}

/** Menus and footers repeat on every page; keep one copy. */
export function dedupe(docs: Doc[]) {
  const seen = new Set<string>()
  return docs
    .map((d) => ({
      url: d.url,
      text: d.text.split("\n").map((l) => l.trim()).filter((l) => {
        if (!l) return false
        // short lines with numbers are often prices or hours, which may repeat
        if (l.length < 25 && /\d/.test(l)) return true
        if (seen.has(l)) return false
        seen.add(l)
        return true
      }).join("\n"),
    }))
    .filter((d) => d.text.length > 20)
}

export function chunk(text: string, size = 1200) {
  const out: string[] = []
  let current = ""
  for (const line of text.split("\n")) {
    for (let i = 0; i < line.length; i += size) {
      const part = line.slice(i, i + size)
      if (current && current.length + part.length > size) {
        out.push(current)
        current = ""
      }
      current += `${current ? "\n" : ""}${part}`
    }
  }
  if (current.trim()) out.push(current)
  return out
}
