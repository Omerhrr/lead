"use client"
// Getting leads into a campaign: search, paste websites, import, or type one in.
import { Radar, Square, Upload } from "lucide-react"
import { useState } from "react"
import { Badge, Btn, Empty, FileButton, Form, Panel, call, control, cx, readFile, useAction, useTool } from "./kit"

const OUTCOME: Record<string, { label: string; tone: "green" | "amber" | "neutral" | "red" | "blue" }> = {
  added: { label: "Added", tone: "green" }, no_email: { label: "No address", tone: "amber" }, not_fit: { label: "Not a fit", tone: "neutral" },
  unreachable: { label: "Could not read", tone: "red" }, known: { label: "Already had", tone: "blue" },
}

export function FindLeads({ campaign }: { campaign: any }) {
  const id = campaign.id
  const running = campaign.sourcingTarget > 0
  const [count, setCount] = useState(25)
  const [sources, setSources] = useState({ web: true, lists: true, map: true })
  const [sites, setSites] = useState("")
  const [outcome, setOutcome] = useState("")
  const { busy, act } = useAction()
  const { data: checked } = useTool("list_checked_sites", { campaignId: id, ...(outcome ? { outcome } : {}) }, running ? 4000 : 0)
  const counts: Record<string, number> = checked?.counts ?? {}
  const option = (key: keyof typeof sources, label: string, help: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={sources[key]} onChange={(e) => setSources({ ...sources, [key]: e.target.checked })} />
      <span><b className="font-medium">{label}</b><span className="block text-muted-foreground">{help}</span></span>
    </label>
  )
  const lines = sites.split(/[\s,;]+/).filter((s) => s.includes("."))
  return (
    <div className="space-y-4">
      {(running || campaign.sourcingNote) && (
        <div className={cx("flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3 text-sm", running ? "border-primary/40 bg-accent text-accent-foreground" : "bg-card")} role="status">
          <span className="flex items-center gap-2">{running && <Radar className="size-4 animate-pulse" />}{campaign.sourcingNote}</span>
          {running && <Btn small kind="plain" icon={<Square />} onClick={() => act(() => call("stop_finding", { campaignId: id }), "Search stopped")}>Stop</Btn>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Search for companies" note="Finds companies that match the brief and keeps only addresses they publish.">
          {option("web", "Web search", "Several rounds of searches, worded differently each time")}
          {option("lists", "Follow list pages", "Reads “top firms” and directory pages, then visits each company")}
          {option("map", "Map listings", "Local businesses on OpenStreetMap, inside the place in your brief")}
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <label className="text-sm"><span className="mb-1 block font-medium">New leads wanted</span>
              <input type="number" min={1} max={500} className={cx(control, "!w-32")} value={count} onChange={(e) => setCount(Number(e.target.value))} /></label>
            <Btn icon={<Radar />} busy={busy} disabled={running || count < 1 || (!sources.web && !sources.map)} onClick={() => act(() => call("find_leads", { campaignId: id, count, ...sources }), "Search started")}>Find leads</Btn>
          </div>
          <p className="text-xs text-muted-foreground">Map data © OpenStreetMap contributors.</p>
        </Panel>
        <Panel title="Companies you already know" note="Paste website addresses, one per line. Each is read and its contacts added.">
          <textarea aria-label="Website addresses" className={control} rows={6} value={sites} onChange={(e) => setSites(e.target.value)} placeholder={"acmedental.ng\nhttps://boltclinic.com"} />
          <div className="flex justify-end">
            <Btn busy={busy} disabled={!lines.length || lines.length > 200} onClick={() => act(async () => { const r = await call("add_websites", { campaignId: id, websites: lines }); setSites(""); return `Reading ${r.queued} websites` })}>Read {lines.length || ""} website{lines.length === 1 ? "" : "s"}</Btn>
          </div>
        </Panel>
        <Panel title="Import a CSV" note="Needs an email column. Name, company, title, website, phone, country and notes are used when present.">
          <FileButton label="Choose a CSV file" accept=".csv,text/csv" icon={<Upload />} onFile={(f) => act(async () => {
            const r = await call("import_leads_csv", { campaignId: id, csv: await readFile(f, "text") })
            return `Added ${r.added}. Skipped ${r.duplicate} duplicates, ${r.suppressed} on do-not-contact and ${r.invalid} invalid.`
          })} />
        </Panel>
        <Panel title="Add one person">
          <Form clear done="Lead added" submit="Add lead"
            fields={[{ name: "email", label: "Email", type: "email", required: true, wide: true }, { name: "name", label: "Name" }, { name: "company", label: "Company" }, { name: "title", label: "Job title", wide: true }, { name: "facts", label: "What you know about them", type: "area" }]}
            onSubmit={async (v) => { const r = await call("add_lead", { campaignId: id, ...v }); if (r.result !== "added") throw new Error(`Not added: ${r.result}`) }} />
        </Panel>
      </div>

      <Panel title="Websites checked" note="Every site the search looked at. A site is not read twice unless you paste it again." flush
        actions={<select aria-label="Result" className={cx(control, "!w-auto")} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="">All results</option>{Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v.label} ({counts[k] ?? 0})</option>)}
        </select>}>
        {!checked?.items.length && <Empty title="Nothing checked yet" />}
        <ul className="max-h-96 divide-y overflow-y-auto border-t">
          {checked?.items.map((s: any) => (
            <li key={s.id} className="flex items-center gap-3 px-5 py-2 text-sm">
              <a className="w-44 shrink-0 truncate font-medium hover:underline" href={/^https?:\/\//.test(s.url) ? s.url : undefined} target="_blank" rel="noreferrer noopener">{s.domain}</a>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.note}</span>
              <Badge tone={OUTCOME[s.outcome]?.tone}>{OUTCOME[s.outcome]?.label ?? s.outcome}</Badge>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}
