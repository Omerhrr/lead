// Gmail (or any SMTP/IMAP mailbox) with an app password: send, receive, limits.
import nodemailer from "nodemailer"
import { ImapFlow } from "imapflow"
import { simpleParser } from "mailparser"
import { promises as dns } from "dns"
import { db } from "@/platform/db"
import { config } from "@/platform/config"
import { decrypt, encrypt, newToken } from "@/platform/crypto"
import { AppError, notFound } from "@/platform/errors"
import { DAY, startOfDay } from "@/platform/time"
import type { Mailbox } from "@prisma/client"

const password = (m: Mailbox) => (m.secret ? decrypt(m.secret) : m.email === config.gmail.user ? config.gmail.password : "")

/** The mailbox named in the environment is added to the first workspace automatically. */
export async function ensureEnvMailbox() {
  const { user, password: pass } = config.gmail
  if (!user || !pass) return
  const ws = await db.workspace.findFirst({ orderBy: { createdAt: "asc" } })
  if (!ws) return
  await db.mailbox.upsert({ where: { workspaceId_email: { workspaceId: ws.id, email: user } }, update: {}, create: { workspaceId: ws.id, email: user } })
}

function transport(user: string, pass: string) {
  const { smtpHost: host, smtpPort: port, insecure } = config.gmail
  return nodemailer.createTransport({
    host, port, secure: port === 465 && !insecure, ignoreTLS: insecure,
    auth: { user, pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  })
}

export interface Outgoing {
  to: string
  subject: string
  text: string
  fromName?: string
  inReplyTo?: string
  references?: string[]
  unsubscribeUrl?: string
  /** a calendar invitation */
  ics?: string
}

export async function send(mailbox: Mailbox, mail: Outgoing): Promise<{ messageId: string }> {
  const messageId = `<${newToken(16)}@${mailbox.email.split("@")[1]}>`
  await transport(mailbox.email, password(mailbox)).sendMail({
    from: { name: mail.fromName || mailbox.displayName || mailbox.email, address: mailbox.email },
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    messageId,
    ...(mail.ics ? { icalEvent: { method: "REQUEST", content: mail.ics } } : {}),
    ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo, references: mail.references ?? mail.inReplyTo } : {}),
    ...(mail.unsubscribeUrl
      ? { headers: { "List-Unsubscribe": `<${mail.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
      : {}),
  })
  return { messageId }
}

/** Account and sign-in mail from the environment mailbox. */
export async function sendSystemMail(to: string, subject: string, text: string) {
  const { user, password: pass } = config.gmail
  if (!user || !pass) return false
  await transport(user, pass).sendMail({ from: { name: "Jidout", address: user }, to, subject, text })
  return true
}

/** How many more this mailbox may send today, following its ramp-up. */
export async function remainingToday(m: Mailbox) {
  const age = Math.floor((Date.now() - m.createdAt.getTime()) / DAY)
  const cap = Math.min(m.dailyLimit, m.rampStart + age * m.rampStep)
  const sent = await db.sendLog.count({ where: { mailboxId: m.id, createdAt: { gte: startOfDay() } } })
  return Math.max(0, cap - sent)
}

export async function list(workspaceId: string) {
  const boxes = await db.mailbox.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } })
  return Promise.all(
    boxes.map(async ({ secret, lastUid: _uid, junkUid: _junk, ...m }) => ({
      ...m,
      fromEnvironment: !secret,
      remainingToday: await remainingToday({ ...m, secret, lastUid: 0, junkUid: 0 }),
    }))
  )
}

export async function add(workspaceId: string, email: string, appPassword: string, displayName: string) {
  email = email.trim().toLowerCase()
  const pass = appPassword.replace(/\s/g, "")
  try {
    await transport(email, pass).verify()
  } catch (e) {
    throw new AppError(`Could not sign in to that mailbox: ${e instanceof Error ? e.message : "unknown error"}`)
  }
  await db.mailbox.upsert({
    where: { workspaceId_email: { workspaceId, email } },
    update: { secret: encrypt(pass), displayName, status: "active", pauseReason: null },
    create: { workspaceId, email, secret: encrypt(pass), displayName },
  })
}

export async function update(workspaceId: string, id: string, data: { status?: "active" | "paused"; dailyLimit?: number; rampStart?: number; rampStep?: number; displayName?: string }) {
  const r = await db.mailbox.updateMany({ where: { id, workspaceId }, data: { ...data, ...(data.status === "active" ? { pauseReason: null } : {}) } })
  if (!r.count) throw notFound("Mailbox")
}

export async function remove(workspaceId: string, id: string) {
  await db.mailbox.deleteMany({ where: { id, workspaceId } })
}

export const pause = (id: string, reason: string) => db.mailbox.update({ where: { id }, data: { status: "paused", pauseReason: reason.slice(0, 200) } })

export interface Incoming {
  from: string
  subject: string
  text: string
  messageId: string
  references: string[]
  autoSubmitted: boolean
  /** addresses a bounce notice says could not be reached */
  bounced: string[]
}

export async function parse(source: Buffer | string): Promise<Incoming> {
  const p = await simpleParser(source)
  const from = p.from?.value[0]?.address?.toLowerCase() ?? ""
  const raw = source.toString()
  const isBounce = /^(mailer-daemon|postmaster)@/.test(from)
  const failed = String(p.headers.get("x-failed-recipients") ?? "")
  const permanent = !/^Status:\s*4\./im.test(raw)
  const bounced = isBounce && permanent
    ? [...new Set([...failed.split(","), ...[...raw.matchAll(/^Final-Recipient:\s*rfc822;\s*(\S+)/gim)].map((m) => m[1])].map((s) => s.trim().toLowerCase()).filter(Boolean))]
    : []
  const refs = [p.inReplyTo, ...(Array.isArray(p.references) ? p.references : p.references ? [p.references] : [])].filter(Boolean) as string[]
  const auto = String(p.headers.get("auto-submitted") ?? "no").toLowerCase() !== "no"
  return { from, subject: p.subject ?? "", text: p.text ?? "", messageId: p.messageId ?? "", references: refs, autoSubmitted: auto, bounced }
}

/** Handle what arrived in one folder since the last look. Returns the new position. */
async function readFolder(client: ImapFlow, path: string, last: number, first: boolean, handle: (m: Incoming) => Promise<void>, save: (uid: number) => Promise<unknown>) {
  const box = await client.mailboxOpen(path, { readOnly: true })
  const end = box.uidNext - 1
  if (first) return void (await save(end))
  if (end <= last) return
  const found: Array<{ uid: number; source: Buffer }> = []
  for await (const msg of client.fetch(`${last + 1}:${Math.min(end, last + 100)}`, { source: true }, { uid: true })) {
    if (msg.source && msg.uid > last) found.push({ uid: msg.uid, source: msg.source })
  }
  for (const m of found) {
    await handle(await parse(m.source))
    await save(m.uid)
  }
}

/**
 * Read new mail in the inbox and the spam folder. Read-only: nothing is marked, moved or deleted.
 * The first look at a folder only notes where it ends, so old mail is never processed.
 */
export async function sync(mailbox: Mailbox, handle: (m: Incoming) => Promise<void>) {
  const { imapHost: host, imapPort: port, insecure } = config.gmail
  const client = new ImapFlow({
    host, port, secure: !insecure, auth: { user: mailbox.email, pass: password(mailbox) }, logger: false,
    ...(insecure ? { doSTARTTLS: false } : {}), socketTimeout: 30_000, connectionTimeout: 10_000,
  })
  client.on("error", () => {})
  const set = (data: object) => db.mailbox.update({ where: { id: mailbox.id }, data })
  try {
    await client.connect()
    await readFolder(client, "INBOX", mailbox.lastUid, mailbox.lastSyncAt === null, handle, (lastUid) => set({ lastUid }))
    await set({ lastSyncAt: new Date(), lastError: null })
    const junk = (await client.list()).find((f) => f.specialUse === "\\Junk")
    if (junk) {
      await readFolder(client, junk.path, mailbox.junkUid, mailbox.junkSyncedAt === null, handle, (junkUid) => set({ junkUid }))
      await set({ junkSyncedAt: new Date() })
    }
  } catch (e) {
    await set({ lastError: (e instanceof Error ? e.message : "sync failed").slice(0, 200) })
  } finally {
    await client.logout().catch(() => client.close())
  }
}

/** SPF and DMARC lookup for a custom sending domain. Gmail addresses are handled by Google. */
export async function checkDomain(domain: string) {
  const txt = async (name: string) => (await dns.resolveTxt(name).catch(() => [] as string[][])).map((r) => r.join(""))
  return {
    domain,
    spf: (await txt(domain)).find((r) => r.startsWith("v=spf1")) ?? null,
    dmarc: (await txt(`_dmarc.${domain}`)).find((r) => r.startsWith("v=DMARC1")) ?? null,
    dkimGoogle: (await txt(`google._domainkey.${domain}`)).some((r) => r.includes("p=")),
  }
}
