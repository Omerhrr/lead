"use client"
// Shared pieces every screen is built from.
import * as Dialog from "@radix-ui/react-dialog"
import * as Dropdown from "@radix-ui/react-dropdown-menu"
import { Loader2, MoreHorizontal, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react"
import { toast } from "sonner"

export async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  if (res.status === 401) window.location.href = "/auth/login"
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`)
  return data as T
}
export const call = <T = any,>(name: string, args: unknown = {}) => api<T>(`/api/app/${name}`, args)

const reloaders = new Set<() => unknown>()
/** After a change, every list on screen fetches again. */
export const refreshAll = () => Promise.all([...reloaders].map((r) => r()))

export function useTool<T = any>(name: string, args: unknown = {}, refreshMs = 0) {
  const key = JSON.stringify(args)
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState("")
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const turn = ++latest.current
    try {
      const d = await call<T>(name, JSON.parse(key))
      // an older, slower answer must not overwrite a newer one
      if (turn === latest.current) { setData(d); setError("") }
    } catch (e) {
      if (turn === latest.current) setError(e instanceof Error ? e.message : "Failed")
    }
  }, [name, key])
  useEffect(() => {
    const first = setTimeout(reload, 0)
    reloaders.add(reload)
    const t = refreshMs ? setInterval(reload, refreshMs) : undefined
    return () => { reloaders.delete(reload); clearTimeout(first); clearInterval(t) }
  }, [reload, refreshMs])
  return { data, error, reload }
}

/** Run an action, say how it went, and refresh what is on screen. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>, done = "") => {
    setBusy(true)
    try {
      const out = await fn()
      if (done) toast.success(done)
      else if (typeof out === "string" && out) toast.success(out)
      await refreshAll()
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work")
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, act }
}

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ")

// ---------- buttons ----------

type Kind = "primary" | "plain" | "quiet" | "danger"
const LOOK: Record<Kind, string> = {
  primary: "bg-primary text-primary-foreground hover:brightness-110",
  plain: "border border-input bg-card hover:bg-muted",
  quiet: "text-muted-foreground hover:bg-muted hover:text-foreground",
  danger: "border border-danger/40 bg-card text-danger hover:bg-danger/10",
}

export function Btn({ kind = "primary", small, busy, icon, children, className, disabled, type = "button", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; small?: boolean; busy?: boolean; icon?: ReactNode }) {
  return (
    <button type={type} disabled={disabled || busy} {...rest}
      className={cx("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[filter,background-color] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
        small ? "h-8 px-2.5 text-[13px]" : "h-9 px-3.5 text-sm", LOOK[kind], className)}>
      {busy ? <Loader2 className="animate-spin" /> : icon}
      {children}
    </button>
  )
}

export interface Item { label: string; onSelect: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean }

export function Menu({ items, label = "More actions" }: { items: Item[]; label?: string }) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild><Btn kind="plain" aria-label={label} className="w-9 !px-0"><MoreHorizontal /></Btn></Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-44 rounded-xl border bg-card p-1 text-sm shadow-xl">
          {items.map((i) => (
            <Dropdown.Item key={i.label} disabled={i.disabled} onSelect={i.onSelect}
              className={cx("flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:bg-muted [&_svg]:size-4", i.danger && "text-danger")}>
              {i.icon}{i.label}
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  )
}

// ---------- dialogs ----------

const overlay = "fixed inset-0 z-40 bg-ink/50 data-[state=open]:animate-in data-[state=open]:fade-in-0"

export function Modal({ title, description, open, onClose, children, wide }: { title: string; description?: string; open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content aria-describedby={description ? undefined : (undefined as never)}
          className={cx("fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-1.5rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border bg-card shadow-2xl", wide ? "max-w-2xl" : "max-w-md")}>
          <div className="flex items-start justify-between gap-3 px-5 pt-5">
            <div>
              <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-1 text-sm text-muted-foreground">{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild><Btn kind="quiet" small aria-label="Close" className="w-8 !px-0"><X /></Btn></Dialog.Close>
          </div>
          <div className="overflow-y-auto p-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Drawer({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}
          className="fixed inset-y-0 right-0 z-40 flex w-full max-w-xl flex-col border-l bg-card shadow-2xl data-[state=open]:animate-in data-[state=open]:slide-in-from-right">
          <div className="airmail h-1.5 shrink-0" aria-hidden />
          <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
            <Dialog.Title className="truncate text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild><Btn kind="quiet" small aria-label="Close" className="w-8 !px-0"><X /></Btn></Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export interface Ask { title: string; body?: string; yes: string; danger?: boolean; type?: string; option?: { label: string; initial: boolean } }
type Answer = { option: boolean } | null
let pending: { ask: Ask; done: (a: Answer) => void } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Ask before doing something that cannot be undone. */
export const confirmAction = (ask: Ask) =>
  new Promise<Answer>((done) => { pending = { ask, done }; emit() })

export function ConfirmHost() {
  const current = useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l) }, () => pending, () => null)
  if (!current) return null
  const close = (a: Answer) => { current.done(a); pending = null; emit() }
  return <Confirm key={current.ask.title} ask={current.ask} close={close} />
}

function Confirm({ ask, close }: { ask: Ask; close: (a: Answer) => void }) {
  const [typed, setTyped] = useState("")
  const [option, setOption] = useState(ask.option?.initial ?? false)
  const ready = !ask.type || typed.trim().toLowerCase() === ask.type.toLowerCase()
  return (
    <Modal open title={ask.title} description={ask.body} onClose={() => close(null)}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) close({ option }) }}>
        {ask.option && (
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={option} onChange={(e) => setOption(e.target.checked)} />{ask.option.label}</label>
        )}
        {ask.type && (
          <label className="block text-sm">Type <b>{ask.type}</b> to confirm
            <input autoFocus className={cx(control, "mt-1.5")} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Btn kind="plain" onClick={() => close(null)}>Cancel</Btn>
          <Btn type="submit" disabled={!ready} className={ask.danger ? "!bg-danger !text-white" : ""}>{ask.yes}</Btn>
        </div>
      </form>
    </Modal>
  )
}

// ---------- layout ----------

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold sm:text-[28px]">{title}</h1>
        {sub && <div className="mt-1 text-sm text-muted-foreground">{sub}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  )
}

export function Panel({ title, note, actions, children, flush }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="rounded-xl border bg-card">
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4">
          <div>
            {title && <h2 className="font-semibold">{title}</h2>}
            {note && <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">{note}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={flush ? "pt-3" : "space-y-3 p-5"}>{children}</div>
    </section>
  )
}

const TONE = {
  neutral: "bg-muted text-muted-foreground",
  blue: "bg-accent text-accent-foreground",
  green: "bg-success/12 text-success",
  red: "bg-danger/12 text-danger",
  amber: "bg-warning/14 text-warning",
}
export const Badge = ({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof TONE }) =>
  <span className={cx("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONE[tone])}>{children}</span>

export function LeadState({ status, stage }: { status: string; stage?: string | null }) {
  if (status === "suppressed") return <Badge tone="red">{stage === "unsubscribed" ? "Unsubscribed" : stage === "bounced" ? "Bounced" : "Do not contact"}</Badge>
  if (status === "rejected") return <Badge>Rejected</Badge>
  if (stage === "booked") return <Badge tone="green">Meeting booked</Badge>
  if (stage === "interested") return <Badge tone="green">Interested</Badge>
  if (stage === "replied") return <Badge tone="blue">Replied</Badge>
  if (stage === "contacted") return <Badge tone="blue">Emailed</Badge>
  if (stage) return <Badge tone={stage === "bounced" || stage === "unsubscribed" ? "red" : "neutral"}>{stage[0].toUpperCase() + stage.slice(1)}</Badge>
  return status === "approved" ? <Badge tone="blue">Approved</Badge> : <Badge tone="amber">To review</Badge>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
      <p className="font-semibold">{title}</p>
      {children && <p className="max-w-sm text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export const Loading = ({ rows = 4 }: { rows?: number }) => (
  <div className="space-y-2 p-5" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="h-8 animate-pulse rounded-lg bg-muted" />)}
  </div>
)

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: string; count?: number }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", value === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 text-muted-foreground">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

// ---------- forms ----------

export const control = "w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-sm placeholder:text-muted-foreground/60"

export interface Field { name: string; label: string; type?: "text" | "area" | "number" | "check" | "select" | "password" | "email"; options?: string[]; required?: boolean; placeholder?: string; hint?: string; wide?: boolean }

export function Form({ fields, initial = {}, submit, onSubmit, clear, done = "Saved", cancel }: { fields: Field[]; initial?: Record<string, any>; submit: string; onSubmit: (v: Record<string, any>) => Promise<unknown>; clear?: boolean; done?: string; cancel?: () => void }) {
  const [v, setV] = useState<Record<string, any>>(initial)
  const { busy, act } = useAction()
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        const out: Record<string, any> = {}
        for (const f of fields) {
          const x = v[f.name] ?? (f.type === "select" ? f.options?.[0] : f.type === "check" ? false : undefined)
          if (x === undefined || x === null || (f.type === "number" && x === "")) continue
          out[f.name] = f.type === "number" ? Number(x) : x
        }
        void act(() => onSubmit(out), done).then((ok) => ok && clear && setV({}))
      }}
    >
      <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
        {fields.map((f) => f.type === "check" ? (
          <label key={f.name} className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-(--primary)" checked={Boolean(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />
            <span>{f.label}{f.hint && <span className="block text-muted-foreground">{f.hint}</span>}</span>
          </label>
        ) : (
          <label key={f.name} className={cx("block text-sm", (f.type === "area" || f.wide) && "sm:col-span-2")}>
            <span className="mb-1 block font-medium">{f.label}</span>
            {f.type === "area" ? (
              <textarea className={control} rows={3} required={f.required} placeholder={f.placeholder} value={v[f.name] ?? ""} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
            ) : f.type === "select" ? (
              <select className={control} value={v[f.name] ?? f.options?.[0]} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
            ) : (
              <input className={control} type={f.type ?? "text"} autoComplete={f.type === "password" ? "new-password" : "off"} required={f.required} placeholder={f.placeholder} value={v[f.name] ?? ""} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
            )}
            {f.hint && <span className="mt-1 block text-xs text-muted-foreground">{f.hint}</span>}
          </label>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        {cancel && <Btn kind="plain" onClick={cancel}>Cancel</Btn>}
        <Btn type="submit" busy={busy}>{submit}</Btn>
      </div>
    </form>
  )
}

export const readFile = (file: File, as: "text" | "base64") =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(as === "text" ? String(r.result) : String(r.result).split(",")[1] ?? "")
    r.onerror = () => reject(r.error)
    if (as === "text") r.readAsText(file)
    else r.readAsDataURL(file)
  })

export function FileButton({ label, accept, onFile, icon, small }: { label: string; accept?: string; onFile: (f: File) => void; icon?: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <Btn kind="plain" small={small} icon={icon} onClick={() => ref.current?.click()}>{label}</Btn>
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f) }} />
    </>
  )
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }))
  const a = Object.assign(document.createElement("a"), { href: url, download: name })
  a.click()
  URL.revokeObjectURL(url)
}

export const when = (d: string | Date) => new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
