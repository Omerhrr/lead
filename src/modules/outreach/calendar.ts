// Meetings from any calendar (Google, Outlook, Apple) through its private iCal address,
// and invitations sent from here.
import { db } from "@/platform/db"
import { decrypt, encrypt } from "@/platform/crypto"
import { AppError } from "@/platform/errors"
import { safeFetch } from "@/platform/safe-fetch"
import * as problems from "@/platform/problems"
import { bookMeeting } from "./meetings"

export interface CalEvent { uid: string; start: Date; status: string; emails: string[] }

/** The offset of a named timezone at a given instant, in milliseconds. */
function offset(at: number, zone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(at)).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at
}

function time(value: string, zone?: string): Date | null {
  const m = value.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/)
  if (!m) return null // all-day entries are not meetings
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  if (m[7] || !zone) return new Date(wall)
  try {
    return new Date(wall - offset(wall - offset(wall, zone), zone))
  } catch {
    return new Date(wall)
  }
}

export function parseCalendar(text: string): CalEvent[] {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)
  const events: CalEvent[] = []
  let e: Partial<CalEvent> | null = null
  let nested = 0
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") e = { emails: [], status: "CONFIRMED" }
    else if (line === "END:VEVENT") {
      if (e?.uid && e.start) events.push(e as CalEvent)
      e = null
    } else if (!e) continue
    else if (line.startsWith("BEGIN:")) nested++
    else if (line.startsWith("END:")) nested--
    else if (!nested) {
      const name = line.split(/[;:]/)[0]
      const value = line.slice(line.lastIndexOf(":") + 1)
      if (name === "UID") e.uid = line.slice(4)
      else if (name === "RECURRENCE-ID") e.uid = `${e.uid}:${value}`
      else if (name === "DTSTART") e.start = time(value, line.match(/TZID=([^;:]+)/)?.[1]) ?? undefined
      else if (name === "STATUS") e.status = value
      else if (name === "ATTENDEE" || name === "ORGANIZER") {
        const email = line.match(/mailto:([^\s;,]+)$/i)?.[1]
        if (email) e.emails!.push(email.toLowerCase())
      }
    }
  }
  return events
}

const MAX = 12_000_000

async function read(url: string) {
  const r = await safeFetch(url, {}, { timeoutMs: 30_000, maxBytes: MAX })
  if (!r.res.ok || !r.text.includes("BEGIN:VCALENDAR")) throw new Error(`the address did not return a calendar (${r.res.status})`)
  return { events: parseCalendar(r.text), complete: r.bytes.length < MAX && r.text.includes("END:VCALENDAR") }
}

export async function connectCalendar(workspaceId: string, address: string) {
  const url = address.trim().replace(/^webcal:/i, "https:")
  if (!url) {
    await db.workspace.update({ where: { id: workspaceId }, data: { calendarFeed: null, calendarAt: null } })
    await problems.clear(workspaceId, "calendar")
    return { connected: false }
  }
  const found = await read(url).catch((e) => { throw new AppError(`Could not read that calendar: ${e.message}`) })
  await db.workspace.update({ where: { id: workspaceId }, data: { calendarFeed: encrypt(url), calendarAt: null } })
  await syncCalendar(workspaceId)
  return { connected: true, events: found.events.length }
}

/** Upcoming events that include someone we emailed become booked meetings. */
export async function syncCalendar(workspaceId: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
  if (!ws.calendarFeed) return
  await db.workspace.update({ where: { id: workspaceId }, data: { calendarAt: new Date() } })
  let feed: Awaited<ReturnType<typeof read>>
  try {
    feed = await read(decrypt(ws.calendarFeed))
    await problems.clear(workspaceId, "calendar")
  } catch (e) {
    await problems.report(workspaceId, "calendar", `Your calendar could not be read: ${e instanceof Error ? e.message : "error"}`)
    return
  }
  const soon = feed.events.filter((e) => e.start.getTime() > Date.now() - 86_400_000)
  const seen = new Set<string>()
  for (const event of soon) {
    const externalId = `ics:${workspaceId}:${event.uid}`
    if (event.status === "CANCELLED") continue
    seen.add(externalId)
    const known = await db.meeting.findUnique({ where: { externalId } })
    if (known && known.status === "confirmed" && known.startsAt.getTime() === event.start.getTime()) continue
    const lead = await db.lead.findFirst({ where: { workspaceId, email: { in: event.emails }, touchCount: { gt: 0 } }, orderBy: { createdAt: "desc" } })
    if (!lead) continue
    // Cal.com or a note by hand may already hold this one
    if (!known && (await db.meeting.findFirst({ where: { leadId: lead.id, startsAt: event.start, status: "confirmed" } }))) continue
    await bookMeeting(workspaceId, lead.id, event.start, "calendar", externalId)
  }
  // what left the calendar is cancelled, but never on the strength of a cut-off download
  if (feed.complete) {
    await db.meeting.updateMany({
      where: { workspaceId, source: "calendar", status: "confirmed", startsAt: { gt: new Date() }, externalId: { notIn: [...seen] } },
      data: { status: "cancelled" },
    })
  }
}

/** Every workspace's calendar, at most every 10 minutes. */
export async function syncCalendars() {
  const due = await db.workspace.findMany({ where: { calendarFeed: { not: null }, OR: [{ calendarAt: null }, { calendarAt: { lt: new Date(Date.now() - 10 * 60_000) } }] }, select: { id: true } })
  for (const w of due) await syncCalendar(w.id)
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/[,;]/g, "\\$&").replace(/\r?\n/g, "\\n")

export function invitation(input: { uid: string; start: Date; minutes: number; title: string; location: string; from: { name: string; email: string }; to: { name: string; email: string } }) {
  const end = new Date(input.start.getTime() + input.minutes * 60_000)
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Jidout//EN", "METHOD:REQUEST", "BEGIN:VEVENT",
    `UID:${input.uid}`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(input.start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${escape(input.title)}`, ...(input.location ? [`LOCATION:${escape(input.location)}`] : []),
    `ORGANIZER;CN="${input.from.name.replace(/["\r\n]/g, "")}":mailto:${input.from.email}`,
    `ATTENDEE;CN="${input.to.name.replace(/["\r\n]/g, "")}";RSVP=TRUE:mailto:${input.to.email}`,
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n")
}
