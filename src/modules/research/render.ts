// Pages that only show text after JavaScript runs are opened in a headless Chrome.
// The browser never touches the network itself: every request is fetched here, through
// the same guard that refuses private addresses, and handed back to it.
import { lookup } from "dns/promises"
import type { Browser, Route } from "playwright-core"
import { config } from "@/platform/config"
import { safeFetch } from "@/platform/safe-fetch"

export const canRender = () => Boolean(config.rendererUrl || config.chromiumPath)

async function connect(): Promise<Browser> {
  const { chromium } = await import("playwright-core")
  if (config.rendererUrl) {
    // Chrome only answers DevTools calls addressed to an IP or localhost
    const url = new URL(config.rendererUrl)
    url.hostname = (await lookup(url.hostname, { family: 4 })).address
    return chromium.connectOverCDP(url.href, { timeout: 15_000 })
  }
  return chromium.launch({
    executablePath: config.chromiumPath,
    // nothing the guard below does not serve can leave the browser
    args: ["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--dns-prefetch-disable"],
  })
}

const DROP = new Set(["content-encoding", "content-length", "transfer-encoding", "set-cookie", "connection"])

async function serve(route: Route) {
  const req = route.request()
  if (["image", "media", "font", "stylesheet"].includes(req.resourceType())) return route.abort()
  try {
    const headers = await req.allHeaders()
    for (const k of Object.keys(headers)) if (k.startsWith(":") || ["host", "connection", "content-length", "accept-encoding"].includes(k)) delete headers[k]
    const body = req.postDataBuffer()
    const r = await safeFetch(req.url(), { method: req.method(), headers, ...(body ? { body: new Uint8Array(body) } : {}) }, { timeoutMs: 10_000, maxBytes: 4_000_000 })
    await route.fulfill({ status: r.res.status, headers: Object.fromEntries([...r.res.headers].filter(([k]) => !DROP.has(k))), body: r.bytes })
  } catch {
    await route.abort().catch(() => {})
  }
}

let queue: Promise<unknown> = Promise.resolve()

/** The page's HTML after its scripts have run, or null. One page at a time, to spare memory. */
export function render(url: string): Promise<string | null> {
  if (!canRender()) return Promise.resolve(null)
  const job = queue.then(async () => {
    let browser: Browser | undefined
    try {
      browser = await connect()
      const context = await browser.newContext({ serviceWorkers: "block" })
      try {
        await context.route("**/*", serve)
        await context.routeWebSocket(/.*/, (ws) => ws.close())
        const page = await context.newPage()
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 })
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {})
        return await page.content()
      } finally {
        await context.close()
      }
    } catch (e) {
      console.error("[render]", e instanceof Error ? e.message.split("\n")[0] : e)
      return null
    } finally {
      await browser?.close().catch(() => {})
    }
  })
  queue = job
  return job
}
