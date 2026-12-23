// End-to-end check: the built app against local stand-ins for Gmail (real SMTP
// and IMAP protocols), DeepSeek, SearXNG and two company websites.
//   bun run build && bun run test
import { spawn, execSync } from "child_process"
import { createServer } from "http"
import { connect } from "net"
import { mkdtempSync, existsSync, readFileSync } from "fs"
import { tmpdir } from "os"
import path from "path"
import { createHmac } from "crypto"
// @ts-ignore test-only servers without type packages
import { SMTPServer } from "smtp-server"
// @ts-ignore
import hoodiecrow from "hoodiecrow-imap"
import { simpleParser } from "mailparser"
import { PrismaClient } from "@prisma/client"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js"

const APP = "http://127.0.0.1:3917"
const OWNER = "owner@gmail.example"
const tmp = mkdtempSync(path.join(tmpdir(), "jidout-e2e-"))
const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  NODE_ENV: "production", PORT: "3917", HOSTNAME: "127.0.0.1", DATABASE_URL: `file:${tmp}/e2e.db`, DATA_DIR: tmp,
  APP_URL: APP, APP_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e", OWNER_EMAIL: OWNER,
  DEEPSEEK_API_KEY: "test", LLM_BASE_URL: "http://127.0.0.1:3918",
  SEARXNG_URL: "http://127.0.0.1:3919", OVERPASS_URL: "http://127.0.0.1:3919/overpass", SERPER_API_KEY: "", BRAVE_API_KEY: "",
  GMAIL_USER: OWNER, GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop", SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525", IMAP_HOST: "127.0.0.1", IMAP_PORT: "1143",
  ...(existsSync("/usr/bin/google-chrome") ? { CHROMIUM_PATH: "/usr/bin/google-chrome" } : {}),
  MAIL_INSECURE: "true", ALLOW_PRIVATE_FETCH: "true", WORKER_INTERVAL_MS: "700", REPLY_DELAY_MS: "100", CAL_WEBHOOK_SECRET: "calsecret",
}

let failures = 0
const has = (cmd: string) => { try { execSync(`command -v ${cmd}`, { stdio: "ignore" }); return true } catch { return false } }
const hasOcr = has("tesseract") && has("pdftoppm")
const check = (name: string, ok: unknown, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` ${detail}`}`)
  if (!ok) failures++
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms = 20_000): Promise<T | null> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(250)
  }
  check(what, false, "(timed out)")
  return null
}

// ---------- mail ----------
const outbox: Array<{ to: string; subject: string; text: string; messageId: string; headers: Map<string, unknown>; ics: string }> = []
const smtp = new SMTPServer({
  authOptional: true, disabledCommands: ["STARTTLS"], allowInsecureAuth: true,
  onAuth: (a: any, _s: any, cb: any) => (a.password === "abcdefghijklmnop" ? cb(null, { user: a.username }) : cb(new Error("Invalid login: 535"))),
  onData(stream: any, _s: any, cb: any) {
    simpleParser(stream).then((m) => {
      outbox.push({ to: (m.to as any).value[0].address, subject: m.subject ?? "", text: m.text ?? "", messageId: m.messageId ?? "", headers: m.headers, ics: m.attachments.filter((a: any) => a.contentType === "text/calendar").map((a: any) => a.content.toString()).join("") })
      cb()
    })
  },
})
const imap = hoodiecrow({ plugins: ["ID", "UNSELECT"], storage: { INBOX: { messages: [] }, "": { separator: "/", folders: { Spam: { messages: [] } } } }, users: { [OWNER]: { password: "abcdefghijklmnop" } } })

/** put a message into the inbox with a plain IMAP APPEND */
function deliver(raw: string, folder = "INBOX") {
  return new Promise<void>((resolve, reject) => {
    const sock = connect(1143, "127.0.0.1")
    let step = 0
    let buf = ""
    sock.on("error", reject)
    sock.on("data", (d) => {
      buf += d.toString()
      if (step === 0 && buf.includes("* OK")) { step = 1; buf = ""; sock.write(`a LOGIN "${OWNER}" "abcdefghijklmnop"\r\n`) }
      else if (step === 1 && /^a OK/m.test(buf)) { step = 2; buf = ""; sock.write(`b APPEND ${folder} {${Buffer.byteLength(raw)}}\r\n`) }
      else if (step === 2 && buf.includes("+")) { step = 3; buf = ""; sock.write(`${raw}\r\n`) }
      else if (step === 3 && /^b (OK|NO|BAD)/m.test(buf)) { sock.end(); if (/^b OK/m.test(buf)) resolve(); else reject(new Error(buf)) }
    })
  })
}
const email = (from: string, subject: string, body: string, extra: string[] = []) =>
  [`From: <${from}>`, `To: <${OWNER}>`, `Subject: ${subject}`, `Message-ID: <${Math.random().toString(36).slice(2)}@them>`, `Date: ${new Date().toUTCString()}`, ...extra, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", body].join("\r\n")

// ---------- DeepSeek ----------
const llmRequests: any[] = []
let outOfCredit = false
/** calendar and website content the tests change as they go */
let calendar = ""
let changing = "The sauna opens at noon."
const answer = (content: string | null, tool_calls?: unknown) => ({ choices: [{ message: { role: "assistant", content, tool_calls } }], usage: { total_tokens: 10 } })
function fakeModel(body: any) {
  llmRequests.push(body)
  const system: string = body.messages[0].content
  const user: string = body.messages.at(-1).content ?? ""
  const j = (o: unknown) => answer(JSON.stringify(o))
  if (body.tools) {
    if (body.messages.at(-1).role === "tool") return answer(`Done: ${String(user).slice(0, 80)}`)
    const call = (name: string, args: unknown) => answer(null, [{ id: `call_${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: JSON.stringify(args) } }])
    if (/look up/i.test(user)) return call("search_leads", {})
    if (/search the web/i.test(user)) return call("web_search", { query: "x" })
    return /block/i.test(user) ? call("add_suppressions", { values: ["blocked.example"] }) : /reply/i.test(user) ? call("send_reply", { leadId: user.split(" ").at(-1), body: "Hello from the assistant" }) : call("list_campaigns", {})
  }
  // real models often send lists where a line of text is expected
  if (system.includes("You plan a B2B email outreach campaign")) return j({ name: "Hotels in Nigeria", targetRole: ["Manager", "Owner"], offer: "Booking software", customerProblem: "", targetGeography: "Nigeria", targetCompanySize: 20, keywords: ["hotels"], exampleClients: "", positiveCriteria: ["no booking page"], negativeCriteria: "chains", instructions: "Lead with missed bookings.", followupInstructions: "One new point each.", language: "English" })
  if (system.includes("Describe this company")) return j({ summary: "A spa.", offer: ["Massage", "Facials"], proofPoints: "Open all week", competitorQuery: ["spas", "Abuja"] })
  if (system.includes("competitors (up to 5")) return j({ competitors: [], icps: [{ name: "Hotels", targetRole: ["Manager", "Owner"], geography: ["Nigeria"], companySize: 20, problem: "Guests ask for spas", keywords: ["hotels", "resorts"], signals: ["no spa", "many rooms"] }] })
  if (system.includes("single words likely to appear")) return j({ terms: ["price", "pricing", "fee"] })
  if (system.includes("List the facts a customer might ask")) return j({ facts: [user.includes("Zed Spa") ? "Zed Spa is a spa in Abuja." : "It is a business."] })
  if (system.includes("Answer a customer's question")) return j({ answer: user.includes("7,500") ? "A massage is 7,500 naira." : "I do not know.", confident: user.includes("7,500") })
  if (system.includes("physical premises")) return j({ place: "Lagos", tags: [["amenity", "dentist"], ["bad\"];", "x"]] })
  if (system.includes("search queries that find")) return j({ queries: [user.includes("Abuja") ? "clinics abuja" : "dental clinics lagos"] })
  if (system.includes("Is this company a prospect")) {
    const extra = user.match(/Extra Co (\d+)/)
    if (extra) return j({ fit: extra[1] === "7" ? 10 : 70, reason: "Outside the brief", company: `Extra Co ${extra[1]}`, facts: "Has one office.", contacts: [{ email: `hi@extra${extra[1]}.example`, name: "", title: "" }] })
    const acme = user.includes("Acme Dental")
    return j({ fit: 82, company: acme ? "Acme Dental" : "Bolt Clinic", country: "Nigeria", facts: "Opened a second branch.",
      contacts: [{ email: acme ? "jane@acme.example" : "info@bolt.example", name: acme ? "Jane Doe" : "", title: acme ? "Founder" : "" }, { email: "made.up@nowhere.example", name: "Invented", title: "" }] })
  }
  if (system.includes("You write short, plain B2B emails")) return j({ subject: "quick question", body: user.includes("follow-up") ? "Hi, one more thought." : "Hi there, saw your second branch. Worth a chat?" })
  if (system.includes("Classify this reply")) return j({ intent: /price|\?/i.test(user) ? "question" : /interested/i.test(user) ? "interested" : "other" })
  if (system.includes("You answer a reply")) return j({ reply: /refund/i.test(user) ? "I am not sure." : "It is 50 dollars a month.", confident: !/refund/i.test(user) })
  if (system.includes("LinkedIn connection note")) return j({ note: "Hello Jane, would be good to connect." })
  return j({})
}
const llm = createServer((req, res) => {
  let body = ""
  req.on("data", (d) => (body += d))
  req.on("end", () => { res.setHeader("content-type", "application/json"); if (outOfCredit) { res.statusCode = 402; return res.end("{}") } res.end(JSON.stringify(fakeModel(JSON.parse(body)))) })
})

// ---------- search and websites ----------
const hooksSeen: Array<{ event: string; signature: string; body: string }> = []
/** the smallest PDF that holds one line of text */
function pdf(line: string) {
  const stream = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
  let out = "%PDF-1.4\n"
  const at = objects.map((o, i) => { const offset = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return offset })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, "latin1")
}
const overpass: string[] = []
/** an address the way Cloudflare hides it */
const cf = (email: string, key = 42) => [key, ...[...email].map((c) => c.charCodeAt(0) ^ key)].map((n) => n.toString(16).padStart(2, "0")).join("")
const web = createServer((req, res) => {
  const url = new URL(req.url!, `http://${req.headers.host}`)
  if (url.pathname === "/overpass") {
    let body = ""
    req.on("data", (d) => (body += d))
    return void req.on("end", () => {
      overpass.push(decodeURIComponent(body))
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify({ elements: [
        { type: "node", id: 1, tags: { name: "Map Dental", email: "desk@mapdental.example", phone: "+234 1" } },
        { type: "way", id: 2, tags: { name: "Extra Co 4", website: "http://127.0.0.14:3919/" } },
      ] }))
    })
  }
  if (url.pathname === "/search") {
    res.setHeader("content-type", "application/json")
    if (url.searchParams.get("q")?.includes("@")) return res.end(JSON.stringify({ results: [] }))
    if (url.searchParams.get("q")?.includes("clinics abuja")) return res.end(JSON.stringify({ results: [{ title: "Top 10 clinics in Abuja", url: "http://127.0.0.10:3919/list", content: "" }] }))
    return res.end(JSON.stringify({ results: [{ title: "Acme", url: "http://127.0.0.2:3919/", content: "" }, { title: "Bolt", url: "http://127.0.0.3:3919/", content: "" }] }))
  }
  if (url.pathname === "/hook") {
    let body = ""
    req.on("data", (d) => (body += d))
    return void req.on("end", () => { hooksSeen.push({ event: String(req.headers["x-jidout-event"]), signature: String(req.headers["x-jidout-signature"]), body }); res.end("ok") })
  }
  if (url.pathname === "/cal.ics") { res.setHeader("content-type", "text/calendar"); return res.end(calendar) }
  const acme = url.hostname === "127.0.0.2"
  res.setHeader("content-type", "text/html")
  if (url.pathname === "/list") return res.end(`<ol><li><a href="http://127.0.0.11:3919/about-us">one</a></li><li><a href="https://linkedin.com/company/x">skip</a></li></ol>`)
  const n = Number(url.hostname.split(".")[3])
  if (n === 21) return res.end(url.pathname === "/" ? `<div id="app"></div><script>document.getElementById("app").innerHTML = "<h1>Orbit Gym</h1><p>" + ["Monthly", "membership", "costs", "9,000", "naira."].join(" ") + " We have free weights, treadmills, rowing machines and a quiet stretching room. Classes run every morning and evening, coaches are on the floor all day, and there is parking behind the building for members.</p>"</script>` : "")
  if (n === 22) return res.end(url.pathname === "/" ? `<h1>Steam House</h1><p>${changing}</p><p>Steam House is a small bathhouse with a sauna, a cold plunge, two steam rooms and a quiet tea corner. Towels and slippers are provided. Children are not admitted, and booking ahead is advised on weekends and public holidays.</p>` : "")
  if (n === 20) {
    if (url.pathname === "/robots.txt") { res.setHeader("content-type", "text/plain"); return res.end("User-agent: *\nDisallow: /private") }
    if (url.pathname === "/sitemap.xml") { res.setHeader("content-type", "application/xml"); return res.end(`<urlset><url><loc>http://127.0.0.20:3919/treatments</loc></url></urlset>`) }
    if (url.pathname === "/") return res.end(`<h1>Zed Spa</h1><p>A calm place to unwind in the middle of Abuja, open all week.</p><a href="/pricing">Prices</a><a href="/private/staff">x</a><a href="/brochure.pdf">b</a>`)
    if (url.pathname === "/pricing") return res.end(`<h1>Pricing</h1><p>A full body massage has a fee of 7,500 naira per hour.</p>`)
    if (url.pathname === "/treatments") return res.end(`<p>We offer facials and hot stone therapy by appointment only.</p>`)
    if (url.pathname === "/private/staff") return res.end(`<p>SECRET staff rota that crawlers must not read.</p>`)
    if (url.pathname === "/brochure.pdf") { res.setHeader("content-type", "application/pdf"); return res.end(pdf("Gift vouchers never expire at Zed Spa.")) }
    res.statusCode = 404
    return res.end()
  }
  if (n === 12) return res.end(`<h1>Extra Co 12</h1><p>No address here.</p>`)
  // 13 hides its address the Cloudflare way, on a contact page its menu does not link
  if (n === 13) return res.end(url.pathname === "/contact" ? `<h1>Extra Co 13</h1><a href="/cdn-cgi/l/email-protection" data-cfemail="${cf("hi@extra13.example")}">mail</a>` : url.pathname === "/" ? `<h1>Extra Co 13</h1>` : "")
  if (n >= 7 && n <= 14) return res.end(`<h1>Extra Co ${n}</h1><a href="mailto:hi@extra${n}.example">write</a>`)
  res.end(acme
    ? `<h1>Acme Dental</h1><p>Family dentistry in Lagos.</p><a href="mailto:jane@acme.example">Jane</a><a href="tel:+2348000000000">call</a>`
    : `<h1>Bolt Clinic</h1><p>Write to info [at] bolt [dot] example</p>`)
})

async function main() {
  if (!existsSync(".next/standalone/server.js")) throw new Error("Run `bun run build` first")
  execSync("bunx prisma db push --skip-generate", { env, stdio: "ignore" })
  await Promise.all([
    new Promise<void>((r) => smtp.listen(2525, "127.0.0.1", r)),
    new Promise<void>((r) => imap.listen(1143, "127.0.0.1", r)),
    new Promise<void>((r) => llm.listen(3918, "127.0.0.1", r)),
    new Promise<void>((r) => web.listen(3919, "0.0.0.0", r)),
  ])
  const app = spawn("node", [".next/standalone/server.js"], { env, stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  app.stdout.on("data", (d) => (log += d))
  app.stderr.on("data", (d) => (log += d))
  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL })
  try {
    await until("server starts", async () => (await fetch(`${APP}/auth/login`).catch(() => null))?.ok)

    // ---------- sign in ----------
    const post = (p: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
      fetch(`${APP}${p}`, { method: "POST", body: new URLSearchParams(fields), headers: { origin: APP, ...headers }, redirect: "manual" })
    // "no-referrer" makes real browsers send Origin: null, which blocks our own forms
    const signInPage = await (await fetch(`${APP}/auth/login`)).text()
    check("sign-in forms keep their origin in a browser", signInPage.includes('name="referrer" content="same-origin"'))
    await post("/auth/login", { email: "stranger@evil.example" })
    check("strangers get no sign-in link", !outbox.some((m) => m.to === "stranger@evil.example"))
    await post("/auth/login", { email: OWNER })
    const linkMail = await until("sign-in email arrives", () => outbox.find((m) => m.to === OWNER))
    const token = linkMail!.text.match(/token=([\w-]+)/)![1]
    const signed = await post("/auth/verify", { token })
    const cookie = signed.headers.get("set-cookie")?.split(";")[0] ?? ""
    check("sign-in link sets a session", cookie.startsWith("jidout_session="))
    check("sign-in link works once", (await post("/auth/verify", { token })).status === 401)

    const tool = async (name: string, args: unknown = {}) => {
      const r = await fetch(`${APP}/api/app/${name}`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: APP }, body: JSON.stringify(args) })
      return { status: r.status, body: (await r.json()) as any }
    }
    const ok = async (name: string, args: unknown = {}) => {
      const r = await tool(name, args)
      if (r.status !== 200) check(name, false, JSON.stringify(r.body))
      return r.body
    }
    check("forged cookie rejected", (await fetch(`${APP}/api/me`, { headers: { cookie: "jidout_session=abc" } })).status === 401)
    check("cross-site action blocked", (await fetch(`${APP}/api/app/list_campaigns`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status === 403)

    // ---------- campaign and leads ----------
    await ok("list_mailboxes")
    const hookSecret = (await ok("create_webhook", { url: "http://127.0.0.1:3919/hook", events: ["*"] })).secret as string
    const { campaignId } = await ok("create_campaign", { name: "Clinics", offer: "Booking software", customerProblem: "Missed appointments", targetRole: "Founder", scheduleDays: "Mon,Tue,Wed,Thu,Fri,Sat,Sun", workStart: 0, workEnd: 24, linkedinTasks: true })
    check("cannot start without details", (await tool("start_campaign", { campaignId })).status === 400)
    await ok("update_company", { companyName: "Rogan", senderName: "Omer", postalAddress: "1 Test Road, Lagos", bookingUrl: "https://cal.example/omer" })
    await ok("find_leads", { campaignId, count: 2 })
    const found = await until("web search finds leads", async () => { const l = (await ok("search_leads", { campaignId })).leads; return l.length >= 2 && l })
    const emails = (found ?? []).map((l: any) => l.email).sort()
    check("only addresses published on the sites are kept", JSON.stringify(emails) === JSON.stringify(["info@bolt.example", "jane@acme.example"]), JSON.stringify(emails))
    const jane = found!.find((l: any) => l.email === "jane@acme.example")
    check("lead keeps its source page and facts", jane.sourceUrl.startsWith("http://127.0.0.2") && jane.facts.includes("branch"))
    const csv = await ok("import_leads_csv", { campaignId, csv: "email,name,company\nsam@csv.example,Sam,CsvCo\nsam@csv.example,Sam,CsvCo\nbad,x,y\n" })
    check("CSV import counts duplicates and bad rows", csv.added === 1 && csv.duplicate === 1 && csv.invalid === 1, JSON.stringify(csv))
    check("drafts are written for review", (await ok("draft_emails", { campaignId })).written === 3)
    check("nothing is sent before approval", outbox.filter((m) => m.to.endsWith(".example") && m.to !== OWNER).length === 0)

    const all = (await ok("search_leads", { campaignId })).leads
    await ok("review_leads", { leadIds: all.map((l: any) => l.id), decision: "approved" })
    await ok("start_campaign", { campaignId })
    await until("approved leads are emailed", () => ["jane@acme.example", "info@bolt.example", "sam@csv.example"].every((to) => outbox.some((m) => m.to === to)), 40_000)
    const toJane = outbox.find((m) => m.to === "jane@acme.example")!
    check("email has address footer and unsubscribe", toJane.text.includes("1 Test Road") && toJane.text.includes("/u/") && Boolean(toJane.headers.get("list")))
    await sleep(2500)
    check("follow-ups wait for their day", outbox.filter((m) => m.to === "jane@acme.example").length === 1)
    check("LinkedIn note is queued for a person", (await ok("list_tasks")).some((t: any) => t.type === "linkedin"))

    // ---------- replies over IMAP ----------
    await ok("add_reply_fact", { question: "Price?", answer: "50 dollars a month" })
    await deliver(email("jane@acme.example", "Re: quick question", "What is the price?", [`In-Reply-To: ${toJane.messageId}`]))
    const auto = await until("autopilot answers from facts", () => outbox.find((m) => m.to === "jane@acme.example" && m.text.includes("50 dollars")))
    check("answer stays in the thread", auto?.subject.startsWith("Re:") && String(auto.headers.get("references")).includes(toJane.messageId), JSON.stringify(auto?.headers.get("references")))

    const toBolt = outbox.find((m) => m.to === "info@bolt.example")!
    await deliver(email("info@bolt.example", "Re: quick question", "Can we get a refund if it fails?", [`In-Reply-To: ${toBolt.messageId}`]))
    await until("unsure answers become a task", async () => (await ok("list_tasks")).some((t: any) => t.type === "reply_review"))
    check("unsure answer is not sent", outbox.filter((m) => m.to === "info@bolt.example").length === 1)
    await until("you are told a reply is waiting", () => outbox.some((m) => m.to === OWNER && m.subject.includes("is waiting") && m.text.includes("refund")), 30_000)
    const waiting = (await ok("list_tasks")).find((t: any) => t.type === "reply_review")
    check("the task shows their message and the draft apart", waiting.body.includes("refund") && waiting.draft.startsWith("I am not sure."), JSON.stringify(waiting))
    const both = await Promise.all([tool("send_task_reply", { taskId: waiting.id, body: "No refunds, sorry." }), tool("send_task_reply", { taskId: waiting.id, body: "No refunds, sorry." })])
    check("one click sends the reply, once", both.filter((r) => r.status === 200).length === 1 && outbox.filter((m) => m.to === "info@bolt.example" && m.text.includes("No refunds")).length === 1, JSON.stringify(both))
    check("and clears the task", !(await ok("list_tasks")).some((t: any) => t.id === waiting.id))

    await ok("add_lead", { campaignId, email: "kemi@junked.example", name: "Kemi" })
    await ok("review_leads", { leadIds: [(await ok("search_leads", { q: "kemi@" })).leads[0].id], decision: "approved" })
    const toKemi = await until("Kemi is emailed", () => outbox.find((m) => m.to === "kemi@junked.example"), 30_000)
    await deliver(email("kemi@junked.example", "Re: quick question", "Yes, I am interested.", [`In-Reply-To: ${toKemi!.messageId}`]), "Spam")
    await until("a reply in the spam folder is found", () => db.message.findFirst({ where: { direction: "in", body: { contains: "I am interested" } } }), 30_000)
    await until("you are told someone is interested", () => outbox.some((m) => m.to === OWNER && m.subject.includes("Kemi is interested")), 30_000)

    await deliver(email("friend@personal.example", "lunch?", "Are you free?"))
    await deliver(email("sam@csv.example", "Re: quick question", "Please unsubscribe me.\n\n> Hi there"))
    await until("opt-out is honoured", async () => (await ok("list_suppressions")).some((s: any) => s.value === "sam@csv.example"))
    check("unrelated mail is ignored", !(await db.message.findFirst({ where: { body: { contains: "Are you free" } } })))

    await ok("add_lead", { campaignId, email: "gone@dead.example", name: "Gone" })
    const gone = (await ok("search_leads", { q: "gone@dead" })).leads[0]
    await ok("review_leads", { leadIds: [gone.id], decision: "approved" })
    await until("new approval is emailed", () => outbox.some((m) => m.to === "gone@dead.example"), 30_000)
    await deliver(email("mailer-daemon@googlemail.example", "Delivery Status Notification (Failure)", "Final-Recipient: rfc822; gone@dead.example\r\nStatus: 5.1.1"))
    await until("bounce suppresses the address", async () => (await ok("list_suppressions")).some((s: any) => s.value === "gone@dead.example" && s.reason === "hard bounce"))

    const unsubPath = new URL(toBolt.text.match(/https?:\/\/\S+\/u\/[\w-]+/)![0]).pathname
    await fetch(`${APP}${unsubPath}`)
    check("opening the unsubscribe link alone does nothing", !(await db.suppression.findFirst({ where: { value: "info@bolt.example" } })))
    await fetch(`${APP}${unsubPath}`, { method: "POST" })
    check("one-click unsubscribe works", await db.suppression.findFirst({ where: { value: "info@bolt.example" } }))
    check("suppressed lead cannot be emailed by hand", (await tool("send_reply", { leadId: (await ok("search_leads", { q: "bolt" })).leads[0].id, body: "hi" })).status === 400)

    // ---------- meetings and webhooks ----------
    const booking = JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: { uid: "bk1", startTime: "2027-01-05T10:00:00Z", attendees: [{ email: "jane@acme.example" }] } })
    check("unsigned booking rejected", (await fetch(`${APP}/api/hooks/cal`, { method: "POST", body: booking })).status === 401)
    await fetch(`${APP}/api/hooks/cal`, { method: "POST", body: booking, headers: { "x-cal-signature-256": createHmac("sha256", "calsecret").update(booking).digest("hex") } })
    check("signed Cal.com booking is recorded", (await ok("list_meetings")).length === 1)
    await until("webhooks are delivered", () => hooksSeen.some((h) => h.event === "meeting.booked"))
    const h = hooksSeen[0]
    const [t, v1] = h?.signature.split(",").map((p) => p.split("=")[1]) ?? []
    check("webhook signature verifies", h && createHmac("sha256", hookSecret).update(`${t}.${h.body}`).digest("hex") === v1)

    // ---------- assistant with tool calling ----------
    const chat = async (body: unknown) => (await (await fetch(`${APP}/api/assistant`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: APP }, body: JSON.stringify(body) })).json()) as any
    const a1 = await chat({ message: "how are my campaigns?" })
    check("assistant calls a tool and answers", a1.messages?.some((m: any) => m.role === "tool") && a1.messages.at(-1).text.startsWith("Done:"), JSON.stringify(a1).slice(0, 300))
    const a2 = await chat({ message: `send a reply to ${jane.id}` })
    check("assistant waits before sending", a2.pending?.length === 1 && !outbox.some((m) => m.text.includes("from the assistant")))
    await chat({ callId: a2.pending[0].id, approve: false })
    check("declined action is not run", !outbox.some((m) => m.text.includes("from the assistant")))
    check("tool results are sent back to the model", llmRequests.some((r) => r.messages.some((m: any) => m.role === "tool")))

    await chat({ reset: true })
    check("web search runs freely in a clean chat", !(await chat({ message: "search the web" })).pending?.length)
    await chat({ message: "look up my leads" })
    check("after reading strangers' text, going online needs approval", (await chat({ message: "search the web" })).pending?.length === 1)

    // ---------- API keys ----------
    const { key: readKey } = await ok("create_api_key", { name: "ro", scope: "read" })
    const api = (name: string, args: unknown, key: string) => fetch(`${APP}/api/v1/${name}`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(args) })
    check("REST API lists campaigns", (await api("list_campaigns", {}, readKey)).ok)
    check("read key cannot write", (await api("add_suppressions", { values: ["x.example"] }, readKey)).status === 403)
    check("API key cannot reach account actions", (await api("create_api_key", { name: "x", scope: "write" }, readKey)).status === 404)
    check("OpenAPI file is served", Object.keys(((await (await fetch(`${APP}/api/v1/openapi.json`)).json()) as any).paths).length > 25)

    // ---------- finding more ----------
    const two = (await ok("create_campaign", { name: "Abuja", offer: "Booking software", customerProblem: "Missed appointments", targetRole: "Founder", targetGeography: "Abuja" })).campaignId as string
    await ok("find_leads", { campaignId: two, count: 50 })
    const done = async (id: string) => until("lead search finishes", async () => { const c = await ok("get_campaign", { campaignId: id }); return c.sourcingTarget === 0 && c }, 40_000)
    await done(two)
    const wider = (await ok("search_leads", { campaignId: two, sort: "company" })).leads.map((l: any) => `${l.email}:${l.source}`).sort()
    check("list pages and map listings add leads", JSON.stringify(wider) === JSON.stringify(["desk@mapdental.example:map", "hi@extra11.example:web", "hi@extra14.example:web"]), JSON.stringify(wider))
    check("unsafe map tags are dropped", overpass[0]?.includes('"amenity"="dentist"') && !overpass[0].includes("bad"), overpass[0])
    await ok("add_websites", { campaignId: two, websites: ["127.0.0.7:3919", "http://127.0.0.12:3919", "http://127.0.0.13:3919", "nonsense"] })
    await done(two)
    const sites = await ok("list_checked_sites", { campaignId: two })
    const outcome = Object.fromEntries(sites.items.map((x: any) => [x.domain, x.outcome]))
    check("every site checked is recorded with its outcome", outcome["127.0.0.7"] === "not_fit" && outcome["127.0.0.12"] === "no_email" && outcome["127.0.0.13"] === "added", JSON.stringify(outcome))
    check("hidden address on an unlinked contact page is found", (await ok("search_leads", { q: "extra13" })).total === 1)
    await ok("find_leads", { campaignId: two, count: 500 })
    await ok("stop_finding", { campaignId: two })
    await sleep(1500)
    check("a stopped search stays stopped", (await ok("get_campaign", { campaignId: two })).sourcingTarget === 0)

    // ---------- paging, export, editing, deleting ----------
    const rows = ["email,name,company,notes", ...Array.from({ length: 620 }, (_, i) => `p${i}@bulk.example,P${i},Bulk ${i},`), `evil@bulk.example,=HYPERLINK(1),Evil,"a, ""quoted"" note"`]
    await ok("import_leads_csv", { campaignId: two, csv: rows.join("\n") })
    const p1 = await ok("search_leads", { campaignId: two, pageSize: 200 })
    const p4 = await ok("search_leads", { campaignId: two, pageSize: 200, page: 4 })
    check("lists past 500 are paged", p1.total > 620 && p1.pages === 4 && p4.leads.length === p1.total - 600, JSON.stringify([p1.total, p1.pages, p4.leads.length]))
    const out = await ok("export_leads", { campaignId: two })
    check("export has every matching lead", out.count === p1.total && out.csv.startsWith("email,name,"), String(out.count))
    check("export cannot smuggle spreadsheet formulas", out.csv.includes("'=HYPERLINK(1)") && out.csv.includes('"a, ""quoted"" note"') && out.csv.includes("+234 1"))
    check("review can cover everything matching", (await ok("review_leads", { filter: { campaignId: two, q: "bulk" }, decision: "rejected" })).updated === 621)

    const bulk = (await ok("search_leads", { q: "p5@bulk" })).leads[0]
    await db.lead.update({ where: { id: bulk.id }, data: { draftSubject: "s", draftBody: "b" } })
    await ok("update_lead", { leadId: bulk.id, name: "Renamed", email: "renamed@bulk.example" })
    const edited = await ok("get_lead", { leadId: bulk.id })
    check("editing a lead clears its old draft", edited.name === "Renamed" && edited.email === "renamed@bulk.example" && !edited.draftBody)
    check("cannot take another lead's address", (await tool("update_lead", { leadId: bulk.id, email: "p6@bulk.example" })).status === 400)
    check("cannot change an address already emailed", (await tool("update_lead", { leadId: jane.id, email: "other@acme.example" })).status === 400)

    const wiped = await ok("delete_leads", { filter: { campaignId: two, q: "bulk" } })
    check("bulk delete removes everything matching", wiped.deleted === 621 && wiped.blocked === 0, JSON.stringify(wiped))
    check("a misspelt filter deletes nothing", (await tool("delete_leads", { filter: { campaign: two } })).status === 400)
    check("an empty delete is refused", (await tool("delete_leads", {})).status === 400)
    const sentBefore = (await ok("list_mailboxes"))[0].remainingToday
    const samId = (await ok("search_leads", { q: "sam@csv" })).leads[0].id
    const del = await ok("delete_leads", { leadIds: [samId] })
    check("deleting an emailed lead keeps them blocked", del.blocked === 1 && Boolean(await db.suppression.findFirst({ where: { value: "sam@csv.example" } })))
    check("deleting does not give back the day's sending limit", (await ok("list_mailboxes"))[0].remainingToday === sentBefore)

    const [angle1] = (await ok("get_campaign", { campaignId: two })).variants
    check("the only angle cannot be deleted", (await tool("remove_variant", { variantId: angle1.id })).status === 400)
    await ok("add_variant", { campaignId: two, angle: "Second" })
    await ok("update_variant", { variantId: angle1.id, angle: "Reworded" })
    await ok("remove_variant", { variantId: angle1.id })
    await ok("add_variant", { campaignId: two, angle: "Third" })
    const labels = (await ok("get_campaign", { campaignId: two })).variants.map((v: any) => `${v.label}:${v.angle}`).sort()
    check("angles can be edited and deleted", JSON.stringify(labels) === JSON.stringify(["A:Third", "B:Second"]), JSON.stringify(labels))

    await ok("archive_campaign", { campaignId: two })
    check("archived campaigns are listed separately", (await ok("list_campaigns", { archived: true })).length === 1)
    await ok("restore_campaign", { campaignId: two })
    await ok("delete_campaign", { campaignId: two })
    check("a deleted campaign and its leads are gone", (await tool("get_campaign", { campaignId: two })).status === 404 && (await db.lead.count({ where: { campaignId: two } })) === 0 && (await db.siteCheck.count({ where: { campaignId: two } })) === 0)

    // ---------- learning a business ----------
    await ok("learn_website", { url: "http://127.0.0.20:3919/", title: "Zed Spa", campaignId })
    const zed = await until("a website is learned", async () => { const k = await ok("list_knowledge"); return k.sources.find((x: any) => x.title === "Zed Spa" && x.status === "ready") }, 40_000) as any
    const learned = await ok("get_knowledge_source", { sourceId: zed.id })
    const read = learned.pages.map((u: string) => new URL(u).pathname).sort().join(" ")
    check("it follows links, the sitemap and PDFs, but not blocked pages", read === "/ /brochure.pdf /pricing /treatments", read)
    check("it keeps the facts", learned.overview.includes("Zed Spa is a spa"))
    check("PDF text is read", Boolean(await db.knowledgeChunk.findFirst({ where: { sourceId: zed.id, text: { contains: "vouchers never expire" } } })))
    const asked = await ok("ask_knowledge", { question: "How much is a massage?", campaignId })
    check("a question finds the right page", asked.confident && asked.sources[0].endsWith("/pricing"), JSON.stringify(asked))
    const prompt = llmRequests.at(-1).messages.at(-1).content as string
    check("a campaign with its own source uses nothing else", !prompt.includes("50 dollars") && !prompt.includes("Rogan"), prompt.slice(0, 200))
    const general = await ok("ask_knowledge", { question: "How much is a massage?" })
    check("that source stays out of other campaigns", !general.confident && !(llmRequests.at(-1).messages.at(-1).content as string).includes("Zed"))
    await ok("add_knowledge_text", { title: "Notes", text: "Parking is free behind the building on weekends." })
    await ok("ask_knowledge", { question: "Is there parking?" })
    check("pasted text is used", (llmRequests.at(-1).messages.at(-1).content as string).includes("Parking is free"))
    await ok("upload_file", { name: "menu.pdf", mime: "application/pdf", base64: (await (await fetch("http://127.0.0.20:3919/brochure.pdf")).arrayBuffer().then((b) => Buffer.from(b))).toString("base64") })
    check("an uploaded PDF is readable", (await ok("list_knowledge")).files.some((f: any) => f.name === "menu.pdf" && f.readable))
    await ok("remove_knowledge_source", { sourceId: zed.id })
    check("forgetting removes its passages", (await db.knowledgeChunk.count({ where: { sourceId: zed.id } })) === 0)

    // ---------- research ----------
    const study = await ok("research_company", { website: "http://127.0.0.20:3919/" })
    const icp = study.icps[0]
    check("lists from the model become text", icp.keywords === "hotels, resorts" && icp.signals === "no spa, many rooms" && icp.companySize === "20" && study.company.offer === "Massage, Facials", JSON.stringify(icp))
    await db.workspace.updateMany({ data: { research: JSON.stringify({ ...study, icps: [{ ...icp, keywords: ["hotels"], signals: ["no spa"] }] }) } })
    const repaired = (await ok("get_company")).research.icps[0]
    check("research saved before the fix is repaired", repaired.keywords === "hotels" && repaired.signals === "no spa")
    await ok("create_campaign", { name: repaired.name, targetRole: repaired.targetRole, offer: study.company.offer, customerProblem: repaired.problem, targetGeography: repaired.geography, targetCompanySize: repaired.companySize, keywords: repaired.keywords, positiveCriteria: repaired.signals })

    // ---------- campaign written from research ----------
    const brief = await ok("generate_campaign_brief", { audience: "Hotels" })
    check("a whole brief is written from research", brief.name === "Hotels in Nigeria" && brief.targetRole === "Manager, Owner" && brief.customerProblem === "Booking software" && brief.negativeCriteria === "chains" && brief.followupInstructions, JSON.stringify(brief))
    check("the brief can be saved as it is", (await tool("create_campaign", brief)).status === 200)

    // ---------- reports ----------
    const report = await ok("get_report", { days: 30 })
    const clinics = report.campaigns.find((c: any) => c.name === "Clinics")
    check("report adds up", report.totals.sent >= 5 && report.totals.replies >= 2 && report.totals.meetings === 1 && clinics.sent >= 5 && clinics.replyRate > 0 && clinics.replyRate <= 1, JSON.stringify(report.totals))
    check("report has angles, steps, sources and days", report.angles.length && report.steps[0].step === 1 && report.sources.length && report.daily.length === 30)
    check("report downloads as CSV", (await ok("export_report", { days: 7 })).csv.startsWith('"Section","Name"'))

    // ---------- any calendar, and invitations ----------
    const event = (uid: string, start: string, who: string, extra: string[] = []) => ["BEGIN:VEVENT", `UID:${uid}`, start, `ATTENDEE;CN="x";ROLE=REQ-PARTICIPANT:mailto:${who}`, ...extra, "END:VEVENT"]
    const feed = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flat(), "END:VCALENDAR", ""].join("\r\n")
    calendar = feed(event("g1", "DTSTART;TZID=Africa/Lagos:20270210T140000", "kemi@junked.example"), event("g2", "DTSTART:20270211T100000Z", "nobody@else.example"))
    check("an address that is not a calendar is refused", (await tool("connect_calendar", { address: "http://127.0.0.2:3919/" })).status === 400)
    await ok("connect_calendar", { address: "http://127.0.0.2:3919/cal.ics" })
    const held = () => db.meeting.findMany({ where: { source: "calendar" } })
    let rows2 = await held()
    check("a calendar event with a lead becomes a meeting, in the right timezone", rows2.length === 1 && rows2[0].startsAt.toISOString() === "2027-02-10T13:00:00.000Z", JSON.stringify(rows2))
    const company = await ok("get_company")
    check("the calendar address is never given back", company.calendarConnected && !JSON.stringify(company).includes("cal.ics"))
    calendar = feed(event("g1", "DTSTART:20270212T090000Z", "kemi@junked.example"))
    await db.workspace.updateMany({ data: { calendarAt: null } })
    await until("a moved meeting follows", async () => (await held())[0].startsAt.toISOString() === "2027-02-12T09:00:00.000Z")
    calendar = feed()
    await db.workspace.updateMany({ data: { calendarAt: null } })
    await until("a deleted event cancels the meeting", async () => (await held())[0].status === "cancelled")
    await ok("connect_calendar", { address: "" })
    const kemi = (await ok("search_leads", { q: "kemi@" })).leads[0]
    await ok("send_meeting_invite", { leadId: kemi.id, startsAt: "2027-03-01T10:00:00+01:00", location: "https://meet.example/abc" })
    const invited = outbox.filter((m) => m.to === "kemi@junked.example").at(-1)!
    check("the invitation carries a calendar file", invited.ics.includes("DTSTART:20270301T090000Z") && invited.ics.includes("METHOD:REQUEST"), invited.ics || invited.text)

    // ---------- knowledge: JavaScript, scans, re-reading ----------
    const learn = async (url: string) => {
      const { sourceId } = await ok("learn_website", { url })
      await until(`${url} is read`, async () => (await db.knowledgeSource.findUnique({ where: { id: sourceId } }))?.status !== "learning", 60_000)
      return sourceId as string
    }
    const holds = async (sourceId: string, text: string) => Boolean(await db.knowledgeChunk.findFirst({ where: { sourceId, text: { contains: text } } }))
    if (env.CHROMIUM_PATH) check("a site that needs JavaScript is read", await holds(await learn("http://127.0.0.21:3919/"), "9,000 naira"))
    const steam = await learn("http://127.0.0.22:3919/")
    changing = "The sauna now opens at nine."
    await ok("set_knowledge_refresh", { sourceId: steam, everyDays: 1 })
    await db.knowledgeSource.update({ where: { id: steam }, data: { checkedAt: new Date(Date.now() - 2 * 86_400_000) } })
    if (!(await until("a website is read again on schedule", () => holds(steam, "opens at nine"), 60_000))) console.log(await db.knowledgeSource.findUnique({ where: { id: steam } }), await db.knowledgeChunk.findMany({ where: { sourceId: steam } }))
    if (hasOcr) {
      await ok("upload_file", { name: "scan.pdf", mime: "application/pdf", base64: readFileSync("scripts/fixtures/scanned.pdf").toString("base64") })
      check("a scanned PDF is read", (await ok("list_knowledge")).files.some((f: any) => f.name === "scan.pdf" && f.readable))
    }

    // ---------- failure warnings ----------
    check("all is well to begin with", (await ok("get_health")).ok, JSON.stringify(await ok("get_health")))
    outOfCredit = true
    await tool("ask_knowledge", { question: "Is there parking?" })
    const sick = await ok("get_health")
    check("an AI account out of credit is reported", !sick.ok && /credit/i.test(JSON.stringify(sick.problems)), JSON.stringify(sick))
    await db.problem.updateMany({ data: { since: new Date(Date.now() - 3_600_000) } })
    await until("and you are emailed about it", () => outbox.some((m) => m.to === OWNER && m.subject.includes("needs attention") && /credit/i.test(m.text)))
    outOfCredit = false
    await ok("ask_knowledge", { question: "Is there parking?" })
    check("the warning clears when it works again", (await ok("get_health")).ok)

    // ---------- MCP with the official client, including OAuth ----------
    const unauth = await fetch(`${APP}/mcp`, { method: "POST", body: "{}" })
    check("MCP asks for sign-in", unauth.status === 401 && unauth.headers.get("www-authenticate")?.includes("oauth-protected-resource"))
    let authUrl: URL | undefined
    let saved: any = {}
    const provider: any = {
      redirectUrl: "http://127.0.0.1:3999/callback",
      clientMetadata: { client_name: "E2E client", redirect_uris: ["http://127.0.0.1:3999/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
      clientInformation: () => saved.client, saveClientInformation: (c: any) => (saved.client = c),
      tokens: () => saved.tokens, saveTokens: (t: any) => (saved.tokens = t),
      saveCodeVerifier: (v: string) => (saved.verifier = v), codeVerifier: () => saved.verifier,
      redirectToAuthorization: (u: URL) => (authUrl = u),
    }
    const transport = () => new StreamableHTTPClientTransport(new URL(`${APP}/mcp`), { authProvider: provider })
    const first = transport()
    await new Client({ name: "e2e", version: "1" }).connect(first).catch((e) => { if (!(e instanceof UnauthorizedError)) throw e })
    check("client discovers and registers", authUrl && saved.client?.client_id)
    const consent = await fetch(authUrl!, { headers: { cookie } })
    check("consent screen shows", (await consent.text()).includes("Connect E2E client?"))
    const fields = Object.fromEntries(authUrl!.searchParams)
    const allowed = await post("/oauth/authorize", { ...fields, decision: "allow", allow_write: "on" }, { cookie })
    const back = new URL(allowed.headers.get("location")!)
    check("returns a code with issuer", back.searchParams.get("code") && back.searchParams.get("iss") === APP)
    await first.finishAuth(back.searchParams.get("code")!)
    const client = new Client({ name: "e2e", version: "1" })
    await client.connect(transport())
    const tools = (await client.listTools()).tools
    check("a signed-in AI app gets every tool", ["create_api_key", "add_mailbox", "upload_file", "get_report", "send_task_reply", "generate_campaign_brief"].every((n) => tools.some((t) => t.name === n)), String(tools.length))
    const called: any = await client.callTool({ name: "list_campaigns", arguments: {} })
    check("MCP tool call works", !called.isError && called.content[0].text.includes("Clinics"))
    const bad: any = await client.callTool({ name: "create_campaign", arguments: {} })
    check("MCP reports bad input", bad.isError)
    const replay = await post("/oauth/token", { grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: saved.client.client_id, redirect_uri: provider.redirectUrl, code_verifier: saved.verifier })
    check("authorization code works once", replay.status === 400)
    const refresh = (rt: string) => post("/oauth/token", { grant_type: "refresh_token", refresh_token: rt, client_id: saved.client.client_id })
    check("replay revoked that sign-in", (await refresh(saved.tokens.refresh_token)).status === 400)
    check("evil redirect is refused", (await fetch(`${APP}/oauth/authorize?${new URLSearchParams({ ...fields, redirect_uri: "https://evil.example/cb" })}`, { headers: { cookie }, redirect: "manual" })).status === 400)
    // KEEP=1 leaves everything running, to look at the screens by hand
    if (process.env.KEEP) { console.log(`KEEP ${cookie}`); await sleep(600_000) }
  } catch (e) {
    check("run completed", false, e instanceof Error ? e.stack : String(e))
  } finally {
    app.kill()
    await db.$disconnect()
    if (failures) console.log(log.slice(-3000))
    console.log(failures ? `\n${failures} failed` : "\nall passed")
    process.exit(failures ? 1 : 0)
  }
}
void main()
