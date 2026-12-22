"use client"
import { Archive, ArchiveRestore, ArrowLeft, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
import { Badge, Btn, Empty, Form, Loading, Menu, Modal, PageHead, Panel, Tabs, call, confirmAction, control, useAction, useTool, type Field } from "./kit"
import { FindLeads } from "./find"
import { LeadTable } from "./leads"
import { Route } from "./route"

export const BRIEF: Field[] = [
  { name: "name", label: "Campaign name", required: true },
  { name: "targetRole", label: "Who you want to reach", required: true, placeholder: "Founder, Operations Manager" },
  { name: "offer", label: "What you offer", type: "area", required: true },
  { name: "customerProblem", label: "Problem it solves", type: "area", required: true },
  { name: "targetGeography", label: "Where", placeholder: "Lagos" },
  { name: "targetCompanySize", label: "Company size" },
  { name: "keywords", label: "Industries and keywords" },
  { name: "exampleClients", label: "Example clients" },
  { name: "positiveCriteria", label: "Good signs" },
  { name: "negativeCriteria", label: "Rule out" },
  { name: "instructions", label: "How to write", type: "area" },
  { name: "followupInstructions", label: "Follow-up guidance", type: "area" },
  { name: "language", label: "Language", placeholder: "English" },
]
const SENDING: Field[] = [
  { name: "dailyLimit", label: "Emails per day", type: "number", hint: "First emails and follow-ups together" },
  { name: "maxTouches", label: "Emails per person", type: "number" },
  { name: "delayDays", label: "Days between emails", type: "number" },
  { name: "timezone", label: "Timezone" },
  { name: "workStart", label: "Send from hour", type: "number" },
  { name: "workEnd", label: "Send until hour", type: "number" },
  { name: "scheduleDays", label: "Days", wide: true, hint: "For example Mon,Tue,Wed,Thu,Fri" },
  { name: "autopilot", label: "Autopilot", type: "check", hint: "Answer replies by itself when your reply facts cover the question" },
  { name: "autoOptimize", label: "Tune automatically", type: "check", hint: "Retire weak angles, pause or scale up" },
  { name: "linkedinTasks", label: "LinkedIn notes", type: "check", hint: "Queue a note for you to send after the first email" },
]

const STATUS: Record<string, "green" | "amber" | "neutral" | "blue"> = { sending: "green", paused: "amber", draft: "neutral", archived: "neutral" }
const label = (s: string) => s[0].toUpperCase() + s.slice(1)

export function Campaigns({ id, go }: { id?: string; go: (path: string) => void }) {
  return id ? <Campaign key={id} id={id} go={go} /> : <CampaignList go={go} />
}

function CampaignList({ go }: { go: (path: string) => void }) {
  const [archived, setArchived] = useState(false)
  const { data, error } = useTool<any[]>("list_campaigns", { archived }, 10000)
  const [creating, setCreating] = useState(false)
  const create = <Btn icon={<Plus />} onClick={() => setCreating(true)}>New campaign</Btn>
  return (
    <div className="space-y-5">
      <PageHead title="Campaigns">
        <Btn kind="quiet" icon={<Archive />} onClick={() => setArchived(!archived)}>{archived ? "Show active" : "Show archived"}</Btn>
        {create}
      </PageHead>
      {error && <p className="text-sm text-danger">{error}</p>}
      <Panel flush>
        {!data && <Loading />}
        {data?.length === 0 && (archived ? <Empty title="Nothing archived" /> : <Empty title="No campaigns yet" action={create}>A campaign holds one offer, the people you want to reach and the emails to them.</Empty>)}
        <ul className="-mt-3 divide-y">
          {data?.map((c) => (
            <li key={c.id}>
              <button className="grid w-full gap-x-4 gap-y-2 px-5 py-4 text-left hover:bg-muted/50 md:grid-cols-[1fr_auto]" onClick={() => go(`campaigns/${c.id}`)}>
                <span className="min-w-0">
                  <span className="flex items-center gap-2"><b className="truncate text-base">{c.name}</b><Badge tone={STATUS[c.status]}>{label(c.status)}</Badge>{c.sourcing && <Badge tone="blue">Finding leads</Badge>}</span>
                  <span className="block truncate text-sm text-muted-foreground">{c.pauseReason || c.sourcingNote || " "}</span>
                </span>
                <span className="grid grid-cols-4 gap-5 text-right text-sm">
                  {[["Found", c.leads], ["Emailed", c.contacted], ["Replied", c.replied], ["Meetings", c.booked]].map(([k, v]) => (
                    <span key={k}><span className="block text-lg font-semibold">{v}</span><span className="text-muted-foreground">{k}</span></span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <Modal wide open={creating} onClose={() => setCreating(false)} title="New campaign" description="Say what you sell and who should hear about it. You can change all of this later.">
        <Form fields={BRIEF} submit="Create campaign" done="Campaign created" cancel={() => setCreating(false)} onSubmit={async (v) => { const r = await call("create_campaign", v); setCreating(false); go(`campaigns/${r.campaignId}`) }} />
      </Modal>
    </div>
  )
}

type Tab = "leads" | "find" | "messages" | "brief" | "sending"

function Campaign({ id, go }: { id: string; go: (path: string) => void }) {
  const { data: c, error } = useTool("get_campaign", { campaignId: id }, 5000)
  const [tab, setTab] = useState<Tab>("leads")
  const { busy, act } = useAction()
  if (error) return <Empty title="Campaign not found" action={<Btn kind="plain" onClick={() => go("campaigns")}>Back to campaigns</Btn>}>{error}</Empty>
  if (!c) return <Loading rows={8} />
  const start = async () => {
    if (await confirmAction({ title: "Start sending?", body: "Approved leads will receive real email, within your schedule and limits.", yes: "Start sending" }))
      await act(() => call("start_campaign", { campaignId: id }), "Sending")
  }
  const archive = async () => {
    if (await confirmAction({ title: "Archive this campaign?", body: "Sending stops and it is hidden. You can restore it later.", yes: "Archive" }))
      if (await act(() => call("archive_campaign", { campaignId: id }), "Archived")) go("campaigns")
  }
  const remove = async () => {
    const ok = await confirmAction({
      title: `Delete “${c.name}”?`, body: `The campaign, its ${c.stats.leads} leads and their messages are removed for good.`, yes: "Delete campaign", danger: true, type: "delete",
      option: { label: "Keep anyone already emailed on the do-not-contact list", initial: true },
    })
    if (ok && (await act(() => call("delete_campaign", { campaignId: id, blockContacted: ok.option }), "Campaign deleted"))) go("campaigns")
  }
  return (
    <div className="space-y-5">
      <button className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" onClick={() => go("campaigns")}><ArrowLeft className="size-4" />Campaigns</button>
      <PageHead title={c.name} sub={<span className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[c.status]}>{label(c.status)}</Badge>{c.pauseReason}</span>}>
        {c.status === "sending" ? <Btn kind="plain" icon={<Pause />} busy={busy} onClick={() => act(() => call("pause_campaign", { campaignId: id }), "Paused")}>Pause</Btn>
          : c.status === "archived" ? <Btn icon={<ArchiveRestore />} busy={busy} onClick={() => act(() => call("restore_campaign", { campaignId: id }), "Restored")}>Restore</Btn>
          : <Btn icon={<Play />} busy={busy} onClick={start}>Start sending</Btn>}
        <Menu items={[
          { label: "Edit brief", icon: <Pencil />, onSelect: () => setTab("brief") },
          ...(c.status === "archived" ? [] : [{ label: "Archive", icon: <Archive />, onSelect: archive }]),
          { label: "Delete campaign", icon: <Trash2 />, danger: true, onSelect: remove },
        ]} />
      </PageHead>
      <Route totals={c.stats} />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: "leads", label: "Leads", count: c.stats.leads }, { id: "find", label: c.sourcingTarget > 0 ? "Finding leads…" : "Find leads" },
        { id: "messages", label: "Message angles", count: c.variants.length }, { id: "brief", label: "Brief" }, { id: "sending", label: "Sending rules" },
      ]} />
      {tab === "leads" && <LeadTable campaignId={id} empty={<>Use <button className="underline" onClick={() => setTab("find")}>Find leads</button> to search, paste websites or import a file.</>} />}
      {tab === "find" && <FindLeads campaign={c} />}
      {tab === "brief" && <Panel title="Brief" note="Changing it rewrites any emails that have not been sent."><Form fields={BRIEF} initial={c} submit="Save brief" done="Brief saved" onSubmit={(v) => call("update_campaign", { campaignId: id, ...v })} /></Panel>}
      {tab === "sending" && <Panel title="Sending rules"><Form fields={SENDING} initial={c} submit="Save rules" onSubmit={(v) => call("update_campaign", { campaignId: id, ...v })} /></Panel>}
      {tab === "messages" && <Angles campaignId={id} variants={c.variants} />}
    </div>
  )
}

function Angles({ campaignId, variants }: { campaignId: string; variants: any[] }) {
  const [editing, setEditing] = useState<any>(null)
  const [angle, setAngle] = useState("")
  const { busy, act } = useAction()
  const remove = async (v: any) => {
    if (await confirmAction({ title: `Delete angle ${v.label}?`, body: "Unsent emails written with it are written again.", yes: "Delete angle", danger: true }))
      await act(() => call("remove_variant", { variantId: v.id }), "Angle deleted")
  }
  return (
    <Panel title="Message angles" note="What each version of the first email leads with. Leads are split between the angles in use, so you can compare them.">
      <ul className="divide-y rounded-lg border">
        {[...variants].sort((a, b) => a.label.localeCompare(b.label)).map((v) => (
          <li key={v.id} className="flex flex-wrap items-start gap-3 p-3 text-sm">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent font-semibold text-accent-foreground">{v.label}</span>
            <div className="min-w-40 flex-1">
              <p>{v.angle}</p>
              <p className="text-muted-foreground">{v.sent} sent, {v.interested} interested{!v.active && ", retired"}</p>
            </div>
            <div className="flex gap-1">
              <Btn small kind="plain" onClick={() => setEditing(v)}>Edit</Btn>
              <Btn small kind="quiet" onClick={() => act(() => call("update_variant", { variantId: v.id, active: !v.active }), v.active ? "Retired" : "Back in use")}>{v.active ? "Retire" : "Use again"}</Btn>
              <Btn small kind="quiet" className="hover:!text-danger" aria-label={`Delete angle ${v.label}`} icon={<Trash2 />} onClick={() => remove(v)} />
            </div>
          </li>
        ))}
      </ul>
      {variants.length < 4 && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await call("add_variant", { campaignId, angle }); setAngle("") }, "Angle added") }}>
          <input aria-label="New angle" className={control} value={angle} onChange={(e) => setAngle(e.target.value)} placeholder="Another angle to test, such as “offer a free audit”" />
          <Btn type="submit" busy={busy} disabled={!angle.trim()}>Add angle</Btn>
        </form>
      )}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={`Edit angle ${editing?.label ?? ""}`}>
        {editing && <Form key={editing.id} fields={[{ name: "angle", label: "Angle", type: "area", required: true }]} initial={editing} submit="Save changes" done="Angle updated" cancel={() => setEditing(null)}
          onSubmit={async (v) => { await call("update_variant", { variantId: editing.id, angle: v.angle }); setEditing(null) }} />}
      </Modal>
    </Panel>
  )
}
