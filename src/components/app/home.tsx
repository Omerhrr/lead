"use client"
import { CircleDashed } from "lucide-react"
import { useState } from "react"
import { Badge, Btn, Empty, PageHead, Panel, cx, useTool, when } from "./kit"
import { LeadDrawer } from "./lead"
import { Route } from "./route"

export function Home({ go }: { go: (path: string) => void }) {
  const { data: s } = useTool("get_setup_status")
  const { data: o, error } = useTool("get_overview", {}, 15000)
  const { data: meetings } = useTool<any[]>("list_meetings")
  const [open, setOpen] = useState<string | null>(null)
  const missing = s && ([
    !s.ai && ["Add your DeepSeek key on the server (DEEPSEEK_API_KEY)", "settings"],
    !s.search && ["Set up web search (SEARXNG_URL, SERPER_API_KEY or BRAVE_API_KEY)", "settings"],
    !s.mailboxes && ["Connect a Gmail mailbox with an app password", "settings"],
    !s.senderName && ["Add your name as sender", "settings"],
    !s.postalAddress && ["Add the postal address printed under emails", "settings"],
  ].filter(Boolean) as string[][])
  return (
    <div className="space-y-5">
      <PageHead title="Today" sub={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}>
        <Btn kind="plain" onClick={() => go("campaigns")}>Open campaigns</Btn>
      </PageHead>
      {error && <p className="text-sm text-danger">{error}</p>}
      {missing?.length ? (
        <Panel title="Finish setting up" note="Sending starts once these are done.">
          <ul className="space-y-1 text-sm">{missing.map(([m, v]) => <li key={m}><button className="flex items-center gap-2 text-left hover:underline" onClick={() => go(v)}><CircleDashed className="size-4 shrink-0 text-warning" />{m}</button></li>)}</ul>
        </Panel>
      ) : null}
      <Route totals={o} />
      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <Sent daily={o?.daily ?? []} />
        <Panel title="Needs you">
          {[["Open tasks", o?.openTasks, "tasks"], ["Interested", o?.interested, "inbox"], ["Bounced", o?.bounced, "leads"], ["Unsubscribed", o?.unsubscribed, "leads"]].map(([k, v, to]) => (
            <button key={k as string} className="flex w-full items-baseline justify-between rounded-lg px-2 py-1 text-sm hover:bg-muted" onClick={() => go(to as string)}>
              <span>{k}</span><span className="text-xl font-semibold">{v ?? "–"}</span>
            </button>
          ))}
        </Panel>
      </div>
      <Panel title="Meetings">
        {!meetings?.length && <Empty title="No meetings yet">Cal.com bookings, and ones you record on a lead, show up here.</Empty>}
        <ul className="divide-y">
          {meetings?.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="w-32 shrink-0 font-medium">{when(m.startsAt)}</span>
              <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => setOpen(m.lead?.id ?? null)}>{m.lead?.name || m.lead?.email || "Deleted lead"} {m.lead?.company}</button>
              <Badge tone={m.status === "confirmed" ? "green" : "neutral"}>{m.status}</Badge>
            </li>
          ))}
        </ul>
      </Panel>
      <LeadDrawer leadId={open} onClose={() => setOpen(null)} />
    </div>
  )
}

function Sent({ daily }: { daily: Array<{ day: string; sent: number }> }) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const max = Math.max(10, ...daily.map((d) => d.sent))
  const top = Math.ceil(max / 10) * 10
  const total = daily.reduce((n, d) => n + d.sent, 0)
  const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })
  const at = hover === null ? null : daily[hover]
  return (
    <Panel title="Emails sent" note={at ? `${short(at.day)}: ${at.sent}` : `${total} in the last 14 days`}
      actions={<Btn small kind="quiet" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</Btn>}>
      {table ? (
        <table className="w-full text-sm"><tbody>{daily.map((d) => <tr key={d.day} className="border-b last:border-0"><td className="py-1">{short(d.day)}</td><td className="text-right">{d.sent}</td></tr>)}</tbody></table>
      ) : (
        <div>
          <div className="relative ml-7 h-40 border-b">
            {[top, top / 2].map((v) => <div key={v} className="absolute inset-x-0 border-t border-border/70" style={{ bottom: `${(v / top) * 100}%` }}><span className="absolute -top-2 -left-7 w-6 text-right text-xs text-muted-foreground">{Math.round(v)}</span></div>)}
            <div className="relative flex h-full items-end gap-0.5">
              {daily.map((d, i) => (
                <button key={d.day} aria-label={`${short(d.day)}: ${d.sent} sent`} className="flex h-full flex-1 items-end justify-center" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}>
                  <span className={cx("w-full max-w-6 rounded-t bg-primary", hover !== null && hover !== i && "opacity-45")} style={{ height: `${(d.sent / top) * 100}%` }} />
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1 ml-7 flex justify-between text-xs text-muted-foreground"><span>{daily[0] && short(daily[0].day)}</span><span>{daily.at(-1) && short(daily.at(-1)!.day)}</span></div>
        </div>
      )}
    </Panel>
  )
}
