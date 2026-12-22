"use client"
// The path a lead travels, with how many are at each step. A real sequence,
// so it reads left to right and each step shows the share that got that far.
import { cx } from "./kit"

export interface Totals { leads: number; approved: number; contacted: number; replied: number; interested: number; booked: number }

const STEPS: Array<{ key: keyof Totals; label: string }> = [
  { key: "leads", label: "Found" },
  { key: "approved", label: "Approved" },
  { key: "contacted", label: "Emailed" },
  { key: "replied", label: "Replied" },
  { key: "interested", label: "Interested" },
  { key: "booked", label: "Meetings" },
]

export function Route({ totals }: { totals?: Totals | null }) {
  return (
    <ol className="grid grid-cols-3 overflow-hidden rounded-xl border bg-card lg:grid-cols-6">
      {STEPS.map((s, i) => {
        const value = totals?.[s.key]
        const from = totals?.leads ?? 0
        const share = from && value !== undefined ? Math.round((value / from) * 100) : 0
        return (
          <li key={s.key} className={cx("relative border-border px-4 pt-3 pb-4", i % 3 !== 0 && "border-l", i >= 3 && "border-t lg:border-t-0", i === 3 && "lg:border-l")}>
            <p className="text-sm text-muted-foreground">{s.label}</p>
            <p className="text-3xl font-bold tracking-tight tabular-nums">{value ?? "–"}</p>
            <div className="mt-2 h-1.5 rounded-full bg-muted" title={`${share}% of found`}>
              <div className={cx("h-full rounded-full", s.key === "booked" ? "bg-success" : "bg-primary")} style={{ width: `${value ? Math.max(4, Math.min(100, share)) : 0}%` }} />
            </div>
          </li>
        )
      })}
    </ol>
  )
}
