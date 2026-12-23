"use client"
import { BookOpen, RefreshCw, Trash2, Upload } from "lucide-react"
import { useState } from "react"
import { NewCampaign } from "./new-campaign"
import { Badge, Btn, Empty, FileButton, Form, Modal, PageHead, Panel, Tabs, call, confirmAction, control, cx, readFile, useAction, useTool } from "./kit"

export function Research({ go }: { go: (path: string) => void }) {
  const { data: c } = useTool("get_company")
  const [audience, setAudience] = useState("")
  const r = c?.research
  return (
    <div className="space-y-5">
      <PageHead title="Research" sub="Start from your own website" />
      <Panel title="Research your company" note="Reads your website, looks up competitors and suggests who to sell to. Takes about a minute.">
        {c && <Form key={c.website} fields={[{ name: "website", label: "Your website", required: true, wide: true, placeholder: "yourcompany.com" }]} initial={{ website: c.website }} submit={r ? "Research again" : "Research"} done="Research finished" onSubmit={(v) => call("research_company", v)} />}
      </Panel>
      {r && <>
        <Panel title="What your site says">
          <p className="max-w-prose text-sm">{r.company.summary}</p>
          {r.company.proofPoints.length > 0 && <ul className="max-w-prose list-disc pl-5 text-sm">{r.company.proofPoints.map((p: string) => <li key={p}>{p}</li>)}</ul>}
        </Panel>
        <Panel title="Who to sell to">
          <ul className="divide-y">
            {r.icps.map((i: any) => (
              <li key={i.name} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm first:pt-0">
                <div className="max-w-prose"><b>{i.name}</b><p>{[i.targetRole, i.geography, i.companySize].filter(Boolean).join(", ")}</p><p className="text-muted-foreground">{i.problem}</p></div>
                <Btn small kind="plain" onClick={() => setAudience(i.name)}>Start a campaign</Btn>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Competitors">
          <ul className="space-y-2 text-sm">{r.competitors.map((x: any) => <li key={x.url}><a className="font-semibold text-primary underline" href={x.url} target="_blank" rel="noreferrer noopener">{x.name}</a> {x.positioning}</li>)}</ul>
        </Panel>
      </>}
      <NewCampaign open={Boolean(audience)} audience={audience} onClose={() => setAudience("")} go={go} />
    </div>
  )
}

export function Knowledge() {
  const { data } = useTool("list_knowledge")
  const [q, setQ] = useState("")
  const { data: dnc } = useTool<any[]>("list_suppressions", { q })
  const [upload, setUpload] = useState<File | null>(null)
  const { act } = useAction()
  const drop = async (title: string, yes: string, fn: () => Promise<unknown>, done: string) => {
    if (await confirmAction({ title, yes, danger: true })) await act(fn, done)
  }
  return (
    <div className="space-y-5">
      <PageHead title="Knowledge" sub="What the autopilot may say, and who it must leave alone" />
      <Sources sources={data?.sources} />
      <TryIt />
      <Panel title="Reply facts" note="Short answers you want it to use, alongside what it has studied and your files. Anything else becomes a task for you.">
        <ul className="divide-y">
          {data?.facts.map((f: any) => (
            <li key={f.id} className="flex items-start justify-between gap-3 py-2 text-sm">
              <div className="max-w-prose"><b>{f.question}</b><p>{f.answer}</p></div>
              <Btn small kind="quiet" aria-label="Delete fact" icon={<Trash2 />} onClick={() => drop("Delete this fact?", "Delete fact", () => call("remove_reply_fact", { factId: f.id }), "Deleted")} />
            </li>
          ))}
        </ul>
        <Form clear done="Fact added" fields={[{ name: "question", label: "Question", required: true, wide: true, placeholder: "How much does it cost?" }, { name: "answer", label: "Answer", type: "area", required: true }]} submit="Add fact" onSubmit={(v) => call("add_reply_fact", v)} />
      </Panel>
      <Panel title="Files" note="PDF, Word and text files are read and used in answers. Anyone with a file's link can download it, so add only what you would send a prospect. Up to 5 MB each.">
        <ul className="divide-y">
          {data?.files.map((f: any) => (
            <li key={f.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 truncate"><a className="font-medium text-primary underline" href={f.url}>{f.name}</a> {f.description} <Badge>{Math.ceil(f.size / 1024)} KB</Badge> {!f.readable && <Badge tone="amber">shared, not read</Badge>}</span>
              <Btn small kind="quiet" aria-label={`Delete ${f.name}`} icon={<Trash2 />} onClick={() => drop(`Delete ${f.name}?`, "Delete file", () => call("remove_file", { fileId: f.id }), "Deleted")} />
            </li>
          ))}
        </ul>
        <FileButton label="Upload a file" icon={<Upload />} onFile={setUpload} />
      </Panel>
      <Panel title="Do not contact" note="Addresses and whole domains that are never emailed.">
        <Form clear done="Added" fields={[{ name: "values", label: "Emails or domains, one per line", type: "area", required: true }]} submit="Add to list" onSubmit={(v) => call("add_suppressions", { values: String(v.values).split(/[\s,;]+/).filter(Boolean) })} />
        <input type="search" aria-label="Search the list" className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm" placeholder="Search the list" value={q} onChange={(e) => setQ(e.target.value)} />
        {dnc?.length === 0 && <Empty title={q ? "No match" : "The list is empty"} />}
        <ul className="max-h-80 divide-y overflow-y-auto">
          {dnc?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <span className="min-w-0 truncate">{s.value} <Badge>{s.reason}</Badge></span>
              <Btn small kind="quiet" onClick={() => drop(`Allow contacting ${s.value} again?`, "Allow", () => call("remove_suppression", { suppressionId: s.id }), "Removed from the list")}>Remove</Btn>
            </li>
          ))}
        </ul>
      </Panel>
      <Modal open={Boolean(upload)} onClose={() => setUpload(null)} title="Upload file" description={upload?.name}>
        {upload && <Form fields={[{ name: "description", label: "What is it?", wide: true, hint: "Helps the autopilot choose when to share it." }]} submit="Upload" done="Uploaded" cancel={() => setUpload(null)}
          onSubmit={async (v) => { await call("upload_file", { name: upload.name, description: v.description ?? "", mime: upload.type || "application/octet-stream", base64: await readFile(upload, "base64") }); setUpload(null) }} />}
      </Modal>
    </div>
  )
}

/** Which campaign may use a source. */
function UseFor({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const { data } = useTool<any[]>("list_campaigns", {})
  return (
    <select aria-label={label} className={cx(control, "!w-auto max-w-56")} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All campaigns</option>
      {data?.map((c) => <option key={c.id} value={c.id}>Only {c.name}</option>)}
      {value && data && !data.some((c) => c.id === value) && <option value={value}>A campaign no longer listed</option>}
    </select>
  )
}

function Sources({ sources }: { sources?: any[] }) {
  const [mode, setMode] = useState<"website" | "text">("website")
  const [campaignId, setCampaign] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const { act } = useAction()
  const scope = campaignId ? { campaignId } : {}
  const forget = async (s: any) => {
    if (await confirmAction({ title: `Forget ${s.title}?`, body: "Questions can no longer be answered from it.", yes: "Forget it", danger: true }))
      await act(() => call("remove_knowledge_source", { sourceId: s.id }), "Forgotten")
  }
  return (
    <Panel title="Businesses it has studied" note="Give it a website or text and it can answer questions about that business. A campaign with its own sources answers only from those.">
      {sources?.length === 0 && <Empty title="Nothing studied yet">Start with your own website.</Empty>}
      <ul className="divide-y">
        {sources?.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0">
            <div className="min-w-48 flex-1">
              <p><b>{s.title}</b> <Badge tone={s.status === "ready" ? "green" : s.status === "failed" ? "red" : "blue"}>{s.status === "ready" ? "Learned" : s.status === "failed" ? "Failed" : "Reading…"}</Badge></p>
              <p className={s.status === "failed" ? "text-danger" : "text-muted-foreground"}>{s.note}</p>
            </div>
            {s.kind === "website" && (
              <select aria-label={`How often to re-read ${s.title}`} className={cx(control, "!w-auto")} value={s.refreshDays} onChange={(e) => act(() => call("set_knowledge_refresh", { sourceId: s.id, everyDays: Number(e.target.value) }), "Saved")}>
                <option value={0}>Never re-read</option><option value={1}>Re-read daily</option><option value={7}>Re-read weekly</option><option value={30}>Re-read monthly</option>
                {![0, 1, 7, 30].includes(s.refreshDays) && <option value={s.refreshDays}>Every {s.refreshDays} days</option>}
              </select>
            )}
            <UseFor label={`Who uses ${s.title}`} value={s.campaignId ?? ""} onChange={(v) => act(() => call("assign_knowledge", { sourceId: s.id, campaignId: v || null }), "Saved")} />
            <div className="flex gap-1">
              <Btn small kind="plain" icon={<BookOpen />} disabled={s.status === "learning"} onClick={() => setOpen(s.id)}>What it learned</Btn>
              {s.kind === "website" && <Btn small kind="quiet" aria-label={`Read ${s.title} again`} icon={<RefreshCw />} disabled={s.status === "learning"} onClick={() => act(() => call("relearn_website", { sourceId: s.id }), "Reading again")} />}
              <Btn small kind="quiet" aria-label={`Forget ${s.title}`} icon={<Trash2 />} onClick={() => forget(s)} />
            </div>
          </li>
        ))}
      </ul>
      <div className="space-y-3 rounded-xl bg-muted/50 p-4">
        <Tabs value={mode} onChange={setMode} tabs={[{ id: "website", label: "From a website" }, { id: "text", label: "From text" }]} />
        <label className="flex flex-wrap items-center gap-2 text-sm">Use it for <UseFor label="Use it for" value={campaignId} onChange={setCampaign} /></label>
        {mode === "website"
          ? <Form key="w" clear done="Reading the website" submit="Learn this website"
              fields={[{ name: "url", label: "Website", required: true, placeholder: "business.com" }, { name: "title", label: "Business name", placeholder: "Optional" }]}
              onSubmit={(v) => call("learn_website", { ...v, ...scope })} />
          : <Form key="t" clear done="Learned" submit="Learn this text"
              fields={[{ name: "title", label: "Business or topic", required: true, wide: true }, { name: "text", label: "Everything it should know", type: "area", required: true, hint: "Prices, services, hours, policies, common questions." }]}
              onSubmit={(v) => call("add_knowledge_text", { ...v, ...scope })} />}
      </div>
      <Modal wide open={Boolean(open)} onClose={() => setOpen(null)} title="What it learned">
        {open && <Learned sourceId={open} />}
      </Modal>
    </Panel>
  )
}

function Learned({ sourceId }: { sourceId: string }) {
  const { data } = useTool("get_knowledge_source", { sourceId })
  if (!data) return <p className="text-sm">Loading…</p>
  return (
    <div className="space-y-4 text-sm">
      {data.overview ? <ul className="list-disc space-y-1 pl-5">{data.overview.split("\n").map((f: string, i: number) => <li key={i}>{f}</li>)}</ul> : <p>Its passages are searched when a question comes in.</p>}
      {data.pages.length > 0 && <details><summary>{data.pages.length} pages read</summary><ul className="mt-2 space-y-1 break-all text-muted-foreground">{data.pages.map((u: string) => <li key={u}>{u}</li>)}</ul></details>}
    </div>
  )
}

function TryIt() {
  const [question, setQuestion] = useState("")
  const [campaignId, setCampaign] = useState("")
  const [result, setResult] = useState<any>(null)
  const { busy, act } = useAction()
  return (
    <Panel title="Test a question" note="Ask what a client might ask, and see what the autopilot would say. Nothing is sent.">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => setResult(await call("ask_knowledge", { question, ...(campaignId ? { campaignId } : {}) }))) }}>
        <input aria-label="A client's question" className={cx(control, "min-w-64 flex-1 !w-auto")} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="How much does it cost?" />
        <UseFor label="Answer as" value={campaignId} onChange={setCampaign} />
        <Btn type="submit" busy={busy} disabled={!question.trim()}>Ask</Btn>
      </form>
      {result && (
        <div className="space-y-2 rounded-xl border p-4 text-sm" role="status">
          <Badge tone={result.confident ? "green" : "amber"}>{result.confident ? "Sure enough to send" : "Would ask you first"}</Badge>
          <p className="max-w-prose whitespace-pre-wrap">{result.answer}</p>
          {result.sources.length > 0 && <p className="break-all text-muted-foreground">From {result.sources.slice(0, 3).join(", ")}</p>}
        </div>
      )}
    </Panel>
  )
}
