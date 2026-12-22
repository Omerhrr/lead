// Outbound requests to addresses that came from users, models or web pages.
// Refuses private networks (the VPS's own services) and caps size and time.
import { lookup } from "dns/promises"
import { isIP } from "net"
import { config } from "./config"

function isPrivate(ip: string): boolean {
  if (ip.includes(":")) {
    const v = ip.toLowerCase()
    if (v.startsWith("::ffff:")) return isPrivate(v.slice(7))
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")
  }
  const [a, b] = ip.split(".").map(Number)
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw)
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("only http and https addresses are allowed")
  if (config.allowPrivateFetch) return url
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
  if (ips.length === 0 || ips.some(isPrivate)) throw new Error("that address is not public")
  return url
}

export async function safeFetch(raw: string, init: RequestInit = {}, opts: { timeoutMs?: number; maxBytes?: number } = {}) {
  let url = await assertPublicUrl(raw)
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 10_000)
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, { ...init, redirect: "manual", signal })
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (init.method && init.method !== "GET") return { res, text: "", bytes: Buffer.alloc(0), url: url.href }
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).href)
      continue
    }
    const max = opts.maxBytes ?? 600_000
    const reader = res.body?.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (reader && size < max) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
    void reader?.cancel().catch(() => {})
    const bytes = Buffer.concat(chunks)
    return { res, text: bytes.toString("utf8"), bytes, url: url.href }
  }
  throw new Error("too many redirects")
}
