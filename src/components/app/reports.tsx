"use client"
import { Download, Printer } from "lucide-react"
import { useState } from "react"
import { Btn, Empty, Loading, PageHead, Panel, call, control, cx, download, useAction, useTool } from "./kit"

const pct = (n: number) => `${Math.round(n * 100)}%`
const INTENT: Record<string, string> = { interested: "Interested", question: "Asked a question", not_interested: "Not interested", unsubscribe: "Asked to stop", out_of_office: "Out of office", other: "Something else" }
const SOURCE: Record<string, string> = { web: "Web search", map: "OpenStreetMap", csv: "CSV import", manual: "Added by hand" }

export function Reports() {
  const [days, setDays] = useState(30)
  const [campaignId, setCampaign] = useState("")
  const args = { days, ...(campaignId ? { campaignId } : {}) }
  const { data: r, error } = useTool<any>("get_report", args)
  const { data: campaigns } = useTool<any[]>("list_campaigns", {})
  const { busy, act } = useAction()
  const top = Math.max(1, ...(r?.daily.map((d: any) => d.sent) ?? []))
  return (
    <div className="space-y-5">
      <PageHead title="Reports" sub={r ? `${r.from} to ${r.to}` : undefined}>
        <select aria-label="Period" className={cx(control, "!w-auto print:hidden")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
        <select aria-label="Campaign" className={cx(control, "!w-auto max-w-56 print:hidden")} value={campaignId} onChange={(e) => setCampaign(e.target.value)}>
          <option value="">All campaigns</option>
          {campaigns?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <Btn kind="plain" className="print:hidden" icon={<Download />} busy={busy} onClick={() => act(async () => download(`jidout-report-${r.to}.csv`, (await call("export_report", args)).csv))} disabled={!r}>CSV</Btn>
        <Btn kind="plain" className="print:hidden" icon={<Printer />} onClick={() => window.print()} disabled={!r}>Print</Btn>
      </PageHead>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!r && !error && <Loading rows={8} />}
      {r && <>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Emails sent", r.totals.sent], ["People first emailed", r.totals.contacted], ["Replies", r.totals.replies], ["Reply rate", pct(r.totals.replyRate)],
            ["Interested", r.totals.interested], ["Meetings", r.totals.meetings], ["Bounced", r.totals.bounced], ["Unsubscribed", r.totals.unsubscribed]].map(([k, v]) => (
            <div key={k} className="rounded-xl border bg-card p-4"><dt className="text-sm text-muted-foreground">{k}</dt><dd className="text-2xl font-bold">{v}</dd></div>
          ))}
        </dl>
        {!r.totals.sent && !r.totals.replies ? <Panel flush><Empty title="Nothing sent in this period" /></Panel> : <>
          <Panel title="Emails sent per day">
            <div className="flex h-32 items-end gap-px" role="img" aria-label={`${r.totals.sent} emails over ${r.days} days`}>
              {r.daily.map((d: any) => <div key={d.day} title={`${d.day}: ${d.sent} sent, ${d.replies} replies`} className="min-w-0 flex-1 rounded-t-sm bg-primary" style={{ height: `${Math.max(d.sent ? 4 : 1, (d.sent / top) * 100)}%`, opacity: d.sent ? 1 : 0.2 }} />)}
            </div>
          </Panel>
          <Table title="By campaign" first="Campaign" rows={r.campaigns.map((c: any) => [c.name, c.sent, c.contacted, c.replies, pct(c.replyRate), c.interested, c.meetings])} />
          <Table title="By message angle" first="Angle" rows={r.angles.map((a: any) => [`${a.label}: ${a.angle} (${a.campaign})`, a.sent, a.contacted, a.replies, pct(a.replyRate), a.interested, a.meetings])} />
          <Table title="By lead source" first="Source" rows={r.sources.map((s: any) => [SOURCE[s.source] ?? s.source, s.sent, s.contacted, s.replies, pct(s.replyRate), s.interested, s.meetings])} />
          <div className="grid gap-5 lg:grid-cols-2">
            <Simple title="Which email got the reply" head={["Email", "Sent", "First replies"]} rows={r.steps.map((s: any) => [s.step === 1 ? "First email" : `Follow-up ${s.step - 1}`, s.sent, s.replies])} />
            <Simple title="What people answered" head={["Answer", "Replies"]} rows={Object.entries(r.intents).map(([k, v]) => [INTENT[k] ?? k, v as number])} />
          </div>
        </>}
      </>}
    </div>
  )
}

const HEAD = ["Sent", "People", "Replies", "Reply rate", "Interested", "Meetings"]
const Table = ({ title, first, rows }: { title: string; first: string; rows: any[][] }) => <Simple title={title} head={[first, ...HEAD]} rows={rows} />

function Simple({ title, head, rows }: { title: string; head: string[]; rows: any[][] }) {
  return (
    <Panel title={title} flush>
      {rows.length === 0 ? <p className="px-5 pb-4 text-sm text-muted-foreground">Nothing in this period.</p> : (
        <div className="overflow-x-auto pb-2">
          <table className="w-full text-sm">
            <thead><tr>{head.map((h, i) => <th key={h} className={cx("px-5 py-2 font-medium text-muted-foreground", i ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((row, n) => <tr key={n} className="border-t">{row.map((v, i) => <td key={i} className={cx("px-5 py-2", i ? "text-right tabular-nums" : "max-w-xs min-w-40")}>{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
