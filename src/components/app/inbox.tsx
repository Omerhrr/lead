"use client"
import { Check, Copy, Send } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Badge, Btn, Empty, LeadState, Loading, PageHead, Panel, Tabs, call, control, useAction, useTool, when } from "./kit"
import { LeadDrawer } from "./lead"

export function Inbox() {
  const [filter, setFilter] = useState<"all" | "replied" | "hot">("all")
  const [open, setOpen] = useState<string | null>(null)
  const { data } = useTool<any[]>("list_inbox", { filter }, 10000)
  return (
    <div className="space-y-5">
      <PageHead title="Inbox" sub="Every conversation, newest first" />
      <Tabs value={filter} onChange={setFilter} tabs={[{ id: "all", label: "All" }, { id: "replied", label: "Replied" }, { id: "hot", label: "Interested" }]} />
      <Panel flush>
        {!data && <Loading />}
        {data?.length === 0 && <Empty title="No conversations yet">Emails you send and the answers to them appear here.</Empty>}
        <ul className="-mt-3 divide-y">
          {data?.map((t) => (
            <li key={t.leadId}>
              <button onClick={() => setOpen(t.leadId)} className="grid w-full grid-cols-[1fr_auto] gap-x-3 px-5 py-3 text-left text-sm hover:bg-muted/50">
                <span className="truncate"><b>{t.name || t.email}</b> <span className="text-muted-foreground">{t.company}</span></span>
                <span className="text-xs text-muted-foreground">{when(t.lastAt)}</span>
                <span className="truncate text-muted-foreground">{t.lastDirection === "out" ? "You: " : ""}{t.preview}</span>
                <span className="justify-self-end"><LeadState status="approved" stage={t.stage} /></span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <LeadDrawer leadId={open} onClose={() => setOpen(null)} />
    </div>
  )
}

export function Tasks() {
  const { data } = useTool<any[]>("list_tasks", {}, 15000)
  const [open, setOpen] = useState<string | null>(null)
  const { act } = useAction()
  const close = (taskId: string, outcome: "done" | "dismissed") => act(() => call("close_task", { taskId, outcome }), outcome === "done" ? "Done" : "Dismissed")
  return (
    <div className="space-y-5">
      <PageHead title="Tasks" sub="Things only you can do" />
      {!data && <Loading />}
      {data?.length === 0 && <Panel flush><Empty title="Nothing waiting for you">LinkedIn notes to send and replies the autopilot would not answer land here.</Empty></Panel>}
      {data?.map((t) => (
        <Panel key={t.id} title={t.title} actions={<Badge tone={t.type === "linkedin" ? "blue" : "amber"}>{t.type === "linkedin" ? "LinkedIn" : "Reply to check"}</Badge>}>
          {t.body && <p className={t.type === "reply_review" ? "max-w-prose rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap" : "max-w-prose text-sm whitespace-pre-wrap"}>{t.body}</p>}
          {t.type === "reply_review" && <Reply task={t} />}
          <div className="flex flex-wrap gap-2">
            {t.type === "linkedin" && <Btn small kind="plain" icon={<Copy />} onClick={() => navigator.clipboard.writeText(t.body).then(() => toast.success("Copied"))}>Copy text</Btn>}
            <Btn small kind="plain" onClick={() => setOpen(t.leadId)}>Open lead</Btn>
            <Btn small kind="plain" icon={<Check />} onClick={() => close(t.id, "done")}>Mark done</Btn>
            <Btn small kind="quiet" onClick={() => close(t.id, "dismissed")}>Dismiss</Btn>
          </div>
        </Panel>
      ))}
      <LeadDrawer leadId={open} onClose={() => setOpen(null)} />
    </div>
  )
}

function Reply({ task }: { task: { id: string; draft: string } }) {
  const [text, setText] = useState(task.draft)
  const { busy, act } = useAction()
  return (
    <div className="space-y-2">
      <textarea aria-label="Your reply" className={control} rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your reply" />
      <Btn icon={<Send />} busy={busy} disabled={!text.trim()} onClick={() => act(() => call("send_task_reply", { taskId: task.id, body: text }), "Reply sent")}>Send reply</Btn>
    </div>
  )
}
