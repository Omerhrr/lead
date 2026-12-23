"use client"
import { Copy, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Badge, Btn, Empty, Form, Modal, PageHead, Panel, Tabs, call, confirmAction, control, cx, useAction, useTool, when } from "./kit"

type Tab = "sender" | "mail" | "connect" | "team" | "activity"

export function Settings({ admin }: { admin: boolean }) {
  const [tab, setTab] = useState<Tab>("sender")
  const { data: status } = useTool("get_setup_status")
  return (
    <div className="space-y-5">
      <PageHead title="Settings" sub={status && `AI: ${status.ai ?? "not set up"}. Web search: ${status.search ?? "not set up"}.`} />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: "sender", label: "Sender" }, { id: "mail", label: "Mailboxes" },
        ...(admin ? [{ id: "connect" as const, label: "Connections" }, { id: "team" as const, label: "Team" }] : []), { id: "activity", label: "Activity" }]} />
      {tab === "sender" && <><Sender /><Alerts />{admin && <Calendar />}</>}
      {tab === "mail" && <Mail admin={admin} />}
      {tab === "connect" && <Connections url={status?.publicUrl ?? ""} />}
      {tab === "team" && <Team />}
      {tab === "activity" && <Activity />}
    </div>
  )
}

function Sender() {
  const { data } = useTool("get_company")
  return (
    <Panel title="Company and sender" note="Used to write and sign your emails.">
      {data && <Form fields={[{ name: "companyName", label: "Company name" }, { name: "website", label: "Website" }, { name: "senderName", label: "Your name" }, { name: "senderTitle", label: "Your title" },
        { name: "bookingUrl", label: "Booking link", placeholder: "https://cal.com/you", wide: true }, { name: "postalAddress", label: "Postal address", wide: true, hint: "Printed under every email, as anti-spam law requires." }, { name: "offer", label: "What the company offers", type: "area" }]}
        initial={data} submit="Save changes" onSubmit={(v) => call("update_company", v)} />}
    </Panel>
  )
}

function Alerts() {
  const { data } = useTool("get_company")
  return (
    <Panel title="Alerts to you" note="An email when someone is interested, a reply is waiting, a meeting is booked or something stops working.">
      {data && <Form fields={[{ name: "alertEmail", label: "Send alerts to", type: "email", placeholder: "Blank: your sign-in address", wide: true },
        { name: "alerts", label: "Alert me as things happen", type: "check" }, { name: "weeklyReport", label: "Email me a report every Monday", type: "check" }]}
        initial={data} submit="Save alerts" onSubmit={(v) => call("update_company", { alertEmail: v.alertEmail ?? "", alerts: v.alerts, weeklyReport: v.weeklyReport })} />}
    </Panel>
  )
}

function Calendar() {
  const { data } = useTool("get_company")
  const { act } = useAction()
  return (
    <Panel title="Your calendar" note="Meetings with people you emailed are marked as booked, whether they were made with Cal.com, Calendly, Google appointment pages or by hand. Checked every 10 minutes."
      actions={data && <Badge tone={data.calendarConnected ? "green" : "neutral"}>{data.calendarConnected ? "Connected" : "Not connected"}</Badge>}>
      <Form clear done="Calendar saved" fields={[{ name: "address", label: "Private iCal address", type: "password", required: true, wide: true, hint: "Google Calendar: Settings, your calendar, Integrate calendar, Secret address in iCal format. Outlook: Settings, Calendar, Shared calendars, Publish, ICS link." }]}
        submit="Connect calendar" onSubmit={(v) => call("connect_calendar", v)} />
      {data?.calendarConnected && <Btn small kind="quiet" onClick={() => act(() => call("connect_calendar", { address: "" }), "Disconnected")}>Disconnect</Btn>}
    </Panel>
  )
}

function Mail({ admin }: { admin: boolean }) {
  const { data: boxes } = useTool<any[]>("list_mailboxes", {}, 15000)
  const [domain, setDomain] = useState("")
  const [dns, setDns] = useState<any>(null)
  const [limit, setLimit] = useState<any>(null)
  const { busy, act } = useAction()
  return (
    <>
      <Panel title="Mailboxes" note="A new mailbox starts at 10 emails a day and adds 2 a day up to its limit.">
        {boxes?.length === 0 && <Empty title="No mailbox connected" />}
        <ul className="divide-y">
          {boxes?.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0">
              <div>
                <p><b>{b.email}</b> <Badge tone={b.status === "active" ? "green" : "amber"}>{b.status}</Badge></p>
                <p className="text-muted-foreground">{b.remainingToday} left today, limit {b.dailyLimit}{b.fromEnvironment && ". Set on the server"}</p>
                {(b.pauseReason || b.lastError) && <p className="text-danger">{b.pauseReason || b.lastError}</p>}
              </div>
              {admin && <div className="flex gap-2">
                <Btn small kind="plain" onClick={() => act(() => call("update_mailbox", { mailboxId: b.id, status: b.status === "active" ? "paused" : "active" }), b.status === "active" ? "Paused" : "Resumed")}>{b.status === "active" ? "Pause" : "Resume"}</Btn>
                <Btn small kind="plain" onClick={() => setLimit(b)}>Change limit</Btn>
                {!b.fromEnvironment && <Btn small kind="danger" onClick={async () => { if (await confirmAction({ title: `Disconnect ${b.email}?`, yes: "Disconnect", danger: true })) await act(() => call("remove_mailbox", { mailboxId: b.id }), "Disconnected") }}>Disconnect</Btn>}
              </div>}
            </li>
          ))}
        </ul>
      </Panel>
      {admin && <Panel title="Connect another Gmail" note="Create an app password in your Google Account under Security, after turning on 2-Step Verification.">
        <Form clear done="Mailbox connected" fields={[{ name: "email", label: "Gmail address", type: "email", required: true }, { name: "displayName", label: "Display name" }, { name: "appPassword", label: "App password", type: "password", required: true, wide: true }]} submit="Connect mailbox" onSubmit={(v) => call("add_mailbox", v)} />
      </Panel>}
      <Panel title="Check a sending domain" note="Only needed if you send from your own domain.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => setDns(await call("check_domain", { domain }))) }}>
          <input aria-label="Domain" className={control} placeholder="yourdomain.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
          <Btn type="submit" kind="plain" busy={busy} disabled={!domain.trim()}>Check records</Btn>
        </form>
        {dns && <dl className="grid grid-cols-[5rem_1fr] gap-y-1 text-sm break-all">
          <dt>SPF</dt><dd>{dns.spf ?? <Badge tone="red">missing</Badge>}</dd><dt>DMARC</dt><dd>{dns.dmarc ?? <Badge tone="red">missing</Badge>}</dd><dt>DKIM</dt><dd>{dns.dkimGoogle ? <Badge tone="green">found</Badge> : <Badge tone="red">not found</Badge>}</dd>
        </dl>}
      </Panel>
      <Modal open={Boolean(limit)} onClose={() => setLimit(null)} title="Daily limit" description={limit?.email}>
        {limit && <Form fields={[{ name: "dailyLimit", label: "Most emails per day", type: "number", required: true, wide: true }]} initial={limit} submit="Save" cancel={() => setLimit(null)}
          onSubmit={async (v) => { await call("update_mailbox", { mailboxId: limit.id, dailyLimit: v.dailyLimit }); setLimit(null) }} />}
      </Modal>
    </>
  )
}

const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Copied"))

function Connections({ url }: { url: string }) {
  const { data: keys } = useTool<any[]>("list_api_keys")
  const { data: hooks } = useTool("list_webhooks", {}, 10000)
  const [secret, setSecret] = useState("")
  const { act } = useAction()
  return (
    <>
      <Panel title="Claude, ChatGPT and other AI apps" note="Add this address as a custom connector (MCP server), then approve the sign-in.">
        <div className="flex gap-2"><input readOnly aria-label="MCP address" className={cx(control, "font-mono")} value={`${url}/mcp`} /><Btn kind="plain" icon={<Copy />} onClick={() => copy(`${url}/mcp`)}>Copy</Btn></div>
        <p className="text-sm"><a className="text-primary underline" href="/docs">API and tool reference</a></p>
      </Panel>
      <Panel title="API keys">
        {keys?.map((k) => (
          <div key={k.id} className="flex items-center justify-between text-sm"><span>{k.name} <code>{k.prefix}…</code> <Badge>{k.scope}</Badge></span>
            <Btn small kind="danger" onClick={async () => { if (await confirmAction({ title: `Revoke “${k.name}”?`, body: "Anything using it stops working.", yes: "Revoke key", danger: true })) await act(() => call("revoke_api_key", { keyId: k.id }), "Revoked") }}>Revoke</Btn></div>
        ))}
        <Form clear done="Key created" fields={[{ name: "name", label: "Name", required: true }, { name: "scope", label: "Access", type: "select", options: ["read", "write"] }]} submit="Create key" onSubmit={async (v) => setSecret((await call("create_api_key", v)).key)} />
      </Panel>
      <Panel title="Webhooks" note={hooks && `Events: ${hooks.events.join(", ")}`}>
        {hooks?.webhooks.map((h: any) => (
          <div key={h.id} className="text-sm">
            <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-all">{h.url} <Badge>{h.events}</Badge></span>
              <Btn small kind="quiet" aria-label="Delete webhook" icon={<Trash2 />} onClick={async () => { if (await confirmAction({ title: "Delete this webhook?", yes: "Delete webhook", danger: true })) await act(() => call("remove_webhook", { webhookId: h.id }), "Deleted") }} /></div>
            {h.recent.map((d: any, i: number) => <p key={i} className="text-xs text-muted-foreground">{d.event}: {d.status} {d.response}</p>)}
          </div>
        ))}
        <Form clear done="Webhook added" fields={[{ name: "url", label: "URL", required: true }, { name: "events", label: "Events", placeholder: "*", hint: "Comma separated, or * for all" }]} submit="Add webhook"
          onSubmit={async (v) => setSecret((await call("create_webhook", { url: v.url, events: String(v.events || "*").split(",").map((s) => s.trim()) })).secret)} />
      </Panel>
      <Modal open={Boolean(secret)} onClose={() => setSecret("")} title="Copy this now" description="It is shown once.">
        <div className="space-y-3"><code className="block rounded-lg bg-muted p-3 text-sm break-all">{secret}</code><Btn icon={<Copy />} onClick={() => copy(secret)}>Copy</Btn></div>
      </Modal>
    </>
  )
}

function Team() {
  const { data } = useTool("get_team")
  const { act } = useAction()
  const remove = async (memberId: string, who: string) => {
    if (await confirmAction({ title: `Remove ${who}?`, yes: "Remove", danger: true })) await act(() => call("remove_member", { memberId }), "Removed")
  }
  return (
    <Panel title="Team">
      {data?.members.map((m: any) => <div key={m.id} className="flex items-center justify-between text-sm"><span>{m.email} <Badge>{m.role}</Badge></span>{m.role !== "owner" && <Btn small kind="danger" onClick={() => remove(m.id, m.email)}>Remove</Btn>}</div>)}
      {data?.invites.map((i: any) => <div key={i.id} className="flex items-center justify-between text-sm"><span>{i.email} <Badge tone="amber">invited as {i.role}</Badge></span><Btn small kind="plain" onClick={() => remove(i.id, i.email)}>Cancel invite</Btn></div>)}
      <Form clear done="Invitation saved" fields={[{ name: "email", label: "Email", type: "email", required: true }, { name: "role", label: "Role", type: "select", options: ["member", "viewer", "admin"] }]} submit="Invite" onSubmit={(v) => call("invite_member", v)} />
    </Panel>
  )
}

function Activity() {
  const { data } = useTool("get_activity")
  return (
    <>
      <Panel title="Usage, last 30 days">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Object.entries(data?.usage.totals ?? {}).map(([k, v]) => <div key={k}><dd className="text-2xl font-bold">{String(v)}</dd><dt className="text-sm text-muted-foreground">{({ email: "Emails", llm_tokens: "AI tokens", search: "Searches", page: "Pages read" } as Record<string, string>)[k] ?? k}</dt></div>)}
        </dl>
      </Panel>
      <Panel title="Recent activity">
        <ul className="max-h-96 divide-y overflow-y-auto text-sm">{data?.events.map((e: any) => <li key={e.id} className="flex gap-3 py-1.5"><span className="w-28 shrink-0 text-muted-foreground">{when(e.createdAt)}</span><span className="min-w-0 break-words">{e.actor}: {e.action.replace("tool.", "").replace(/_/g, " ")} {e.detail}</span></li>)}</ul>
      </Panel>
    </>
  )
}
