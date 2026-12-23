"use client"
import { Sparkles } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Btn, Form, Modal, call, control, useAction, useTool } from "./kit"
import { BRIEF } from "./brief"

/** A new campaign, typed by hand or written from the research and then checked. */
export function NewCampaign({ open, onClose, go, audience }: { open: boolean; onClose: () => void; go: (path: string) => void; audience?: string }) {
  return (
    <Modal wide open={open} onClose={onClose} title="New campaign" description="Let it be written from your research, or fill it in yourself. Check it before you create it.">
      {open && <Body onClose={onClose} go={go} audience={audience} />}
    </Modal>
  )
}

function Body({ onClose, go, audience = "" }: { onClose: () => void; go: (path: string) => void; audience?: string }) {
  const { data: company } = useTool("get_company")
  const [who, setWho] = useState(audience)
  const [notes, setNotes] = useState("")
  const [draft, setDraft] = useState<{ n: number; values: Record<string, any> }>({ n: 0, values: {} })
  const { busy, act } = useAction()
  const icps: any[] = company?.research?.icps ?? []
  const describe = (name: string) => {
    const i = icps.find((x) => x.name === name)
    return i ? [i.name, i.targetRole, i.geography, i.companySize, i.problem, i.keywords, i.signals].filter(Boolean).join(". ") : name
  }
  const write = (audienceName: string) => act(async () => {
    const values = await call("generate_campaign_brief", { ...(audienceName ? { audience: describe(audienceName) } : {}), ...(notes.trim() ? { notes } : {}) })
    setDraft((d) => ({ n: d.n + 1, values }))
  }, "Written. Read it through, then create it.")
  // opened from a researched audience: write it straight away, once
  const started = useRef(false)
  useEffect(() => {
    if (!audience || !company || started.current) return
    started.current = true
    const t = setTimeout(() => void write(audience), 0)
    return () => clearTimeout(t)
  })
  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-xl bg-muted/50 p-4">
        <p className="text-sm font-medium">Write it for me</p>
        {icps.length > 0 && (
          <select aria-label="Audience from research" className={control} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Best audience from the research</option>
            {icps.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}
          </select>
        )}
        <textarea aria-label="Anything to add" className={control} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything to add? For example: only Lagos, offer a free demo" />
        <Btn kind="plain" icon={<Sparkles />} busy={busy} onClick={() => write(who)}>{draft.n ? "Write it again" : "Write the campaign"}</Btn>
      </div>
      <Form key={draft.n} fields={BRIEF} initial={draft.values} submit="Create campaign" done="Campaign created" cancel={onClose}
        onSubmit={async (v) => { const r = await call("create_campaign", v); onClose(); go(`campaigns/${r.campaignId}`) }} />
    </div>
  )
}
