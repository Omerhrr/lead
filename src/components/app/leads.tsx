"use client"
// The lead list: search, filter, sort, page, pick many, act on them.
import { Check, ChevronLeft, ChevronRight, Download, PenLine, Search, Trash2, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Btn, Empty, LeadState, Loading, Panel, call, confirmAction, control, cx, download, useAction, useTool } from "./kit"
import { LeadDrawer } from "./lead"

const VIEWS = [
  { id: "", label: "All leads", filter: {} },
  { id: "new", label: "To review", filter: { status: "new" } },
  { id: "approved", label: "Approved", filter: { status: "approved" } },
  { id: "contacted", label: "Emailed", filter: { stage: "contacted" } },
  { id: "replied", label: "Replied", filter: { stage: "replied" } },
  { id: "interested", label: "Interested", filter: { stage: "interested" } },
  { id: "rejected", label: "Rejected", filter: { status: "rejected" } },
  { id: "suppressed", label: "Do not contact", filter: { status: "suppressed" } },
]

export function LeadTable({ campaignId, empty }: { campaignId?: string; empty?: React.ReactNode }) {
  const [view, setView] = useState("")
  const [typed, setTyped] = useState("")
  const [q, setQ] = useState("")
  const [check, setCheck] = useState("")
  const [sort, setSort] = useState("score")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [picked, setPicked] = useState<string[]>([])
  const [everything, setEverything] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const { busy, act } = useAction()

  const reset = () => { setPage(1); setPicked([]); setEverything(false) }
  useEffect(() => {
    const t = setTimeout(() => { if (typed !== q) { setQ(typed); reset() } }, 250)
    return () => clearTimeout(t)
  }, [typed, q])

  const filter = { ...(campaignId ? { campaignId } : {}), ...VIEWS.find((v) => v.id === view)!.filter, ...(check ? { verifyStatus: check } : {}), ...(q.trim() ? { q: q.trim() } : {}) }
  const { data, error } = useTool("search_leads", { ...filter, page, pageSize, sort }, 8000)
  const rows: any[] = data?.leads ?? []
  const total: number = data?.total ?? 0
  const chosen = everything ? total : picked.length
  const target = () => (everything ? { filter } : { leadIds: picked })
  const all = rows.length > 0 && rows.every((r) => picked.includes(r.id))
  const many = `${chosen} lead${chosen === 1 ? "" : "s"}`
  const filtered = Boolean(view || check || q)

  const review = (decision: "approved" | "rejected") => act(async () => {
    const r = await call("review_leads", { ...target(), decision })
    setPicked([]); setEverything(false)
    return `${r.updated} ${decision}`
  })
  const remove = async () => {
    const ok = await confirmAction({
      title: `Delete ${many}?`, body: "Their details and messages are removed for good.", yes: `Delete ${many}`, danger: true,
      type: chosen > 25 ? "delete" : undefined,
      option: { label: "Keep anyone already emailed on the do-not-contact list", initial: true },
    })
    if (ok) await act(async () => {
      const r = await call("delete_leads", { ...target(), blockContacted: ok.option })
      setPicked([]); setEverything(false)
      return `${r.deleted} deleted`
    })
  }
  const exportThem = () => act(async () => {
    const r = await call("export_leads", chosen ? target().filter ?? { leadIds: picked } : filter)
    download(r.filename, r.csv)
    return `${r.count} leads exported`
  })
  const write = () => act(async () => {
    const r = await call("draft_emails", { campaignId, limit: 10 })
    return r.written ? `${r.written} first emails written. Open a lead to read them.` : "No leads are missing a first email"
  })

  return (
    <Panel flush>
      <div className="flex flex-wrap items-center gap-2 px-4">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <input className={cx(control, "pl-9")} type="search" aria-label="Search leads" placeholder="Search name, company, email, country" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <select aria-label="Show" className={cx(control, "!w-auto")} value={view} onChange={(e) => { setView(e.target.value); reset() }}>{VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
        <select aria-label="Email check" className={cx(control, "!w-auto")} value={check} onChange={(e) => { setCheck(e.target.value); reset() }}>
          <option value="">Any address</option><option value="valid">Personal inbox</option><option value="risky">Shared or unsure</option>
        </select>
        <select aria-label="Sort by" className={cx(control, "!w-auto")} value={sort} onChange={(e) => { setSort(e.target.value); setPage(1) }}>
          <option value="score">Best fit first</option><option value="newest">Newest first</option><option value="company">Company A to Z</option>
        </select>
        {campaignId && <Btn kind="plain" icon={<PenLine />} busy={busy} onClick={write}>Write 10 emails</Btn>}
        <Btn kind="plain" icon={<Download />} disabled={!total} onClick={exportThem}>Export</Btn>
      </div>

      {chosen > 0 && (
        <div className="sticky top-0 z-10 mt-3 flex flex-wrap items-center gap-2 border-y bg-accent px-4 py-2 text-sm text-accent-foreground">
          <b>{many} selected</b>
          {!everything && all && total > rows.length && <button className="underline" onClick={() => setEverything(true)}>Select all {total}</button>}
          <span className="flex-1" />
          <Btn small icon={<Check />} busy={busy} onClick={() => review("approved")}>Approve</Btn>
          <Btn small kind="plain" onClick={() => review("rejected")}>Reject</Btn>
          <Btn small kind="danger" icon={<Trash2 />} onClick={remove}>Delete</Btn>
          <Btn small kind="quiet" aria-label="Clear selection" icon={<X />} onClick={() => { setPicked([]); setEverything(false) }} />
        </div>
      )}

      {error && <p className="px-5 py-3 text-sm text-danger">{error}</p>}
      {!data && !error && <Loading rows={6} />}
      {data && !rows.length && (filtered
        ? <Empty title="No leads match" action={<Btn kind="plain" onClick={() => { setTyped(""); setQ(""); setView(""); setCheck(""); reset() }}>Clear filters</Btn>} />
        : <Empty title="No leads yet">{empty ?? "Open a campaign to find or import some."}</Empty>)}

      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-y bg-muted/50 text-muted-foreground">
              <tr>
                <th className="w-10 py-2 pl-4"><input type="checkbox" className="size-4 accent-(--primary)" aria-label="Select this page" checked={all}
                  onChange={(e) => { setPicked(e.target.checked ? rows.map((r) => r.id) : []); setEverything(false) }} /></th>
                <th className="py-2 pr-3 font-medium">Company</th>
                <th className="hidden py-2 pr-3 font-medium sm:table-cell">Person</th>
                {!campaignId && <th className="hidden py-2 pr-3 font-medium xl:table-cell">Campaign</th>}
                <th className="hidden py-2 pr-3 text-right font-medium md:table-cell">Fit</th>
                <th className="py-2 pr-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => {
                const on = everything || picked.includes(l.id)
                return (
                  <tr key={l.id} className={cx("border-b last:border-0 hover:bg-muted/50", on && "bg-accent/60")}>
                    <td className="py-2.5 pl-4 align-top"><input type="checkbox" className="size-4 accent-(--primary)" aria-label={`Select ${l.company || l.email}`} checked={on}
                      onChange={(e) => { setEverything(false); setPicked(e.target.checked ? [...picked, l.id] : picked.filter((x) => x !== l.id)) }} /></td>
                    <td className="max-w-0 py-2.5 pr-3 align-top sm:w-2/5">
                      <button className="block max-w-full truncate text-left font-semibold hover:text-primary hover:underline" onClick={() => setOpen(l.id)}>{l.company || l.domain || l.email}</button>
                      <p className="truncate text-muted-foreground"><span className="sm:hidden">{l.name || l.email}</span><span className="hidden sm:inline">{l.facts || l.domain}</span></p>
                    </td>
                    <td className="hidden max-w-56 py-2.5 pr-3 align-top sm:table-cell">
                      <p className="truncate">{l.name || <span className="text-muted-foreground">No name</span>}</p>
                      <p className="truncate text-muted-foreground">{l.email}</p>
                    </td>
                    {!campaignId && <td className="hidden max-w-40 truncate py-2.5 pr-3 align-top xl:table-cell">{l.campaign.name}</td>}
                    <td className="hidden py-2.5 pr-3 text-right align-top md:table-cell">{l.score}</td>
                    <td className="py-2.5 pr-4 align-top">
                      <LeadState status={l.status} stage={l.stage} />
                      {l.draftBody && !l.touchCount && <p className="mt-0.5 text-xs text-muted-foreground">Email written</p>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
          <span>{(data.page - 1) * data.pageSize + 1} to {Math.min(data.page * data.pageSize, total)} of {total}</span>
          <div className="flex items-center gap-2">
            <select aria-label="Leads per page" className={cx(control, "!w-auto !py-1")} value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); reset() }}>{[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} per page</option>)}</select>
            <Btn small kind="plain" aria-label="Previous page" icon={<ChevronLeft />} disabled={data.page <= 1} onClick={() => { setPage(data.page - 1); if (!everything) setPicked([]) }} />
            <span>Page {data.page} of {data.pages}</span>
            <Btn small kind="plain" aria-label="Next page" icon={<ChevronRight />} disabled={data.page >= data.pages} onClick={() => { setPage(data.page + 1); if (!everything) setPicked([]) }} />
          </div>
        </div>
      )}
      <LeadDrawer leadId={open} onClose={() => setOpen(null)} />
    </Panel>
  )
}
