const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function withinSchedule(c: { scheduleDays: string; workStart: number; workEnd: number; timezone: string }, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: isValidTimeZone(c.timezone) ? c.timezone : "UTC", weekday: "short", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now)
  const day = parts.find((p) => p.type === "weekday")?.value ?? WEEKDAYS[now.getUTCDay()]
  const hour = Number(parts.find((p) => p.type === "hour")?.value)
  return c.scheduleDays.split(",").map((d) => d.trim()).includes(day) && hour >= c.workStart && hour < c.workEnd
}

export const DAY = 86_400_000
export const startOfDay = () => new Date(new Date().toISOString().slice(0, 10))
export const today = () => new Date().toISOString().slice(0, 10)
