"use client"
import { ArrowUp, Plus, Wrench } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Btn, PageHead, api, control, cx, refreshAll, useAction } from "./kit"

interface Chat { messages: Array<{ role: string; text: string }>; pending: Array<{ id: string; title: string; args: string }> }
const IDEAS = ["How are my campaigns doing?", "Create a campaign for dental clinics in Lagos", "Who replied and is waiting for me?", "Find 20 more leads for my newest campaign"]

export function Assistant() {
  const [chat, setChat] = useState<Chat>({ messages: [], pending: [] })
  const [text, setText] = useState("")
  const { busy, act } = useAction()
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { void api<Chat>("/api/assistant").then(setChat) }, [])
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }) }, [chat, busy])
  const post = (body: unknown) => act(async () => { setChat(await api<Chat>("/api/assistant", body)); await refreshAll() })
  const send = (message = text.trim()) => {
    if (!message || busy || chat.pending.length) return
    setText("")
    setChat((c) => ({ ...c, messages: [...c.messages, { role: "user", text: message }] }))
    void post({ message })
  }
  return (
    <div className="flex min-h-[calc(100dvh-7rem)] flex-col gap-4">
      <PageHead title="Assistant" sub="Does the same things you can, and asks before sending or deleting">
        <Btn kind="plain" icon={<Plus />} disabled={busy} onClick={() => post({ reset: true })}>New chat</Btn>
      </PageHead>
      <div className="mx-auto w-full max-w-3xl flex-1 space-y-3">
        {!chat.messages.length && (
          <div className="grid gap-2 pt-6 sm:grid-cols-2">
            {IDEAS.map((i) => <button key={i} className="rounded-xl border bg-card p-4 text-left text-sm hover:border-primary" onClick={() => send(i)}>{i}</button>)}
          </div>
        )}
        {chat.messages.map((m, i) => m.role === "tool" ? (
          <p key={i} className="flex items-center gap-1.5 text-xs text-muted-foreground"><Wrench className="size-3 shrink-0" /><span className="truncate">{m.text}</span></p>
        ) : (
          <div key={i} className={cx("rounded-2xl px-4 py-2.5 text-sm break-words whitespace-pre-wrap", m.role === "user" ? "ml-10 bg-primary text-primary-foreground" : "mr-10 border bg-card")}>{m.text}</div>
        ))}
        {chat.pending.map((p) => (
          <div key={p.id} className="space-y-2 rounded-xl border border-warning/60 bg-card p-4 text-sm">
            <p className="font-semibold">Allow “{p.title}”?</p>
            <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-2 text-xs break-all whitespace-pre-wrap">{p.args}</pre>
            <div className="flex gap-2"><Btn small busy={busy} onClick={() => post({ callId: p.id, approve: true })}>Allow</Btn><Btn small kind="plain" disabled={busy} onClick={() => post({ callId: p.id, approve: false })}>Decline</Btn></div>
          </div>
        ))}
        {busy && <p className="text-sm text-muted-foreground" role="status">Working…</p>}
        <div ref={end} />
      </div>
      <form className="sticky bottom-0 mx-auto flex w-full max-w-3xl gap-2 bg-background pt-1 pb-3" onSubmit={(e) => { e.preventDefault(); send() }}>
        <input aria-label="Message" className={cx(control, "h-11")} value={text} onChange={(e) => setText(e.target.value)} placeholder={chat.pending.length ? "Allow or decline the action first" : "Ask, or say what to do"} />
        <Btn type="submit" aria-label="Send" className="h-11 w-11 !px-0" icon={<ArrowUp />} disabled={busy || chat.pending.length > 0 || !text.trim()} />
      </form>
    </div>
  )
}
