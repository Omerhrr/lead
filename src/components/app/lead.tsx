"use client"
import { ExternalLink, Pencil, Send, Trash2 } from "lucide-react"
import { useState } from "react"
import { Badge, Btn, Drawer, Form, LeadState, Loading, call, confirmAction, control, cx, useAction, useTool, when, type Field } from "./kit"

const EDIT: Field[] = [
  { name: "name", label: "Name" },
  { name: "title", label: "Job title" },
  { name: "email", label: "Email", type: "email", required: true, wide: true },
  { name: "company", label: "Company" },
  { name: "domain", label: "Website" },
  { name: "phone", label: "Phone" },
  { name: "country", label: "Country" },
  { name: "linkedinUrl", label: "LinkedIn link", wide: true, placeholder: "https://" },
  { name: "facts", label: "What you know about them", type: "area", hint: "The first email is written from this." },
]

export function LeadDrawer({ leadId, onClose }: { leadId: string | null; onClose: () => void }) {
  return (
    <Drawer open={Boolean(leadId)} onClose={onClose} title="Lead">
      {leadId && <Lead key={leadId} leadId={leadId} onClose={onClose} />}
    </Drawer>
  )
}

function Lead({ leadId, onClose }: { leadId: string; onClose: () => void }) {
  const { data: l, error } = useTool("get_lead", { leadId }, 10000)
  const [editing, setEditing] = useState(false)
  const [reply, setReply] = useState("")
  const [time, setTime] = useState("")
  const [place, setPlace] = useState("")
  const { busy, act } = useAction()
  if (error) return <p className="p-5 text-sm text-danger">{error}</p>
  if (!l) return <Loading />
  const decide = (decision: "approved" | "rejected") => act(() => call("review_leads", { leadIds: [leadId], decision }), decision === "approved" ? "Approved" : "Rejected")
  const remove = async () => {
    const ok = await confirmAction({
      title: "Delete this lead?", body: `${l.name || l.email} and their messages are removed for good.`, yes: "Delete lead", danger: true,
      ...(l.touchCount > 0 ? { option: { label: "Keep them on the do-not-contact list so they are not emailed again", initial: true } } : {}),
    })
    if (ok && (await act(() => call("delete_leads", { leadIds: [leadId], blockContacted: ok.option }), "Lead deleted"))) onClose()
  }
  const block = async () => {
    if (await confirmAction({ title: "Stop contacting this address?", body: `Nothing more will be sent to ${l.email}.`, yes: "Add to do-not-contact", danger: true }))
      await act(() => call("add_suppressions", { values: [l.email] }), "Added to do-not-contact")
  }

  if (editing) return (
    <div className="p-5">
      <Form fields={EDIT} initial={l} submit="Save changes" cancel={() => setEditing(false)} done="Lead updated"
        onSubmit={async (v) => { await call("update_lead", { leadId, ...v }); setEditing(false) }} />
    </div>
  )
  return (
    <div className="space-y-5 p-5">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xl font-semibold">{l.name || l.company || l.email}</p>
            <p className="text-sm text-muted-foreground">{[l.title, l.name && l.company, l.country].filter(Boolean).join(", ")}</p>
          </div>
          <LeadState status={l.status} stage={l.stage} />
        </div>
        <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">Email</dt><dd className="break-all">{l.email} <Badge tone={l.verifyStatus === "valid" ? "green" : "amber"}>{l.verifyReason || "not checked"}</Badge></dd>
          {l.phone && <><dt className="text-muted-foreground">Phone</dt><dd>{l.phone}</dd></>}
          {l.domain && <><dt className="text-muted-foreground">Website</dt><dd>{l.domain}</dd></>}
          {/^https?:\/\//.test(l.linkedinUrl) && <><dt className="text-muted-foreground">LinkedIn</dt><dd><a className="text-primary underline" href={l.linkedinUrl} target="_blank" rel="noreferrer noopener">Open profile</a></dd></>}
          <dt className="text-muted-foreground">Campaign</dt><dd>{l.campaign.name}</dd>
          <dt className="text-muted-foreground">Found by</dt>
          <dd>{({ web: "Web search", map: "OpenStreetMap", csv: "CSV import", manual: "Added by hand" } as Record<string, string>)[l.source] ?? l.source}
            {/^https?:\/\//.test(l.sourceUrl) && <a className="ml-2 inline-flex items-center gap-1 text-primary underline" href={l.sourceUrl} target="_blank" rel="noreferrer noopener">see where<ExternalLink className="size-3" /></a>}</dd>
        </dl>
        {l.facts && <p className="rounded-lg bg-muted p-3 text-sm">{l.facts}</p>}
        {l.lastError && <p className="text-sm text-danger">The last send failed: {l.lastError}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        {l.status === "new" && <><Btn small busy={busy} onClick={() => decide("approved")}>Approve</Btn><Btn small kind="plain" onClick={() => decide("rejected")}>Reject</Btn></>}
        {l.status === "rejected" && <Btn small kind="plain" onClick={() => decide("approved")}>Approve after all</Btn>}
        <Btn small kind="plain" icon={<Pencil />} onClick={() => setEditing(true)}>Edit</Btn>
        {l.status !== "suppressed" && <Btn small kind="quiet" onClick={block}>Do not contact</Btn>}
        <Btn small kind="quiet" icon={<Trash2 />} className="hover:!text-danger" onClick={remove}>Delete</Btn>
      </div>

      {!l.touchCount && l.draftBody && (
        <section className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">First email, not sent yet</h3>
          <Form key={l.draftBody} fields={[{ name: "subject", label: "Subject", wide: true }, { name: "body", label: "Message", type: "area" }]} initial={{ subject: l.draftSubject, body: l.draftBody }} submit="Save draft" done="Draft saved"
            onSubmit={(v) => call("update_draft", { leadId, ...v })} />
        </section>
      )}

      {l.messages.length > 0 && (
        <section className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">Conversation</h3>
          {l.messages.map((m: any) => (
            <article key={m.id} className={cx("rounded-xl p-3 text-sm", m.direction === "out" ? "ml-6 bg-accent" : "mr-6 bg-muted")}>
              <p className="mb-1 text-xs text-muted-foreground">{m.direction === "out" ? (m.kind === "autopilot" ? "Autopilot" : "You") : l.name || l.email}, {when(m.createdAt)}{m.intent ? `, read as ${m.intent.replace(/_/g, " ")}` : ""}</p>
              <p className="mb-1 font-medium">{m.subject}</p>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
            </article>
          ))}
          {l.status !== "suppressed" && (
            <div className="space-y-2">
              <textarea aria-label="Your reply" className={control} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply" />
              <div className="flex justify-end"><Btn small icon={<Send />} busy={busy} disabled={!reply.trim()} onClick={() => act(async () => { await call("send_reply", { leadId, body: reply }); setReply("") }, "Email sent")}>Send email</Btn></div>
            </div>
          )}
        </section>
      )}

      <section className="space-y-2 border-t pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-muted-foreground" htmlFor="meet">Meeting agreed?</label>
          <input id="meet" type="datetime-local" className={cx(control, "!w-auto")} value={time} onChange={(e) => setTime(e.target.value)} />
          <Btn small kind="plain" disabled={busy || !time} onClick={() => act(() => call("record_meeting", { leadId, startsAt: new Date(time).toISOString() }), "Meeting recorded")}>Just record it</Btn>
        </div>
        {l.messages.length > 0 && l.status !== "suppressed" && (
          <div className="flex flex-wrap items-center gap-2">
            <input aria-label="Meeting link or place" className={cx(control, "!w-auto min-w-48 flex-1")} value={place} onChange={(e) => setPlace(e.target.value)} placeholder="Video link or place (optional)" />
            <Btn small disabled={busy || !time} onClick={async () => {
              if (await confirmAction({ title: "Email a calendar invitation?", body: `${l.email} will receive a 30 minute invitation.`, yes: "Send invitation" }))
                await act(() => call("send_meeting_invite", { leadId, startsAt: new Date(time).toISOString(), ...(place.trim() ? { location: place } : {}) }), "Invitation sent")
            }}>Send invitation</Btn>
          </div>
        )}
      </section>
    </div>
  )
}
