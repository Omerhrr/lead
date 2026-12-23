"use client"
import * as Dialog from "@radix-ui/react-dialog"
import { BarChart3, Bot, BookOpen, Building2, CheckSquare, Home as HomeIcon, Inbox as InboxIcon, LogOut, Menu as MenuIcon, Moon, Send, Settings as SettingsIcon, Sun, Users } from "lucide-react"
import { useTheme } from "next-themes"
import { useEffect, useState } from "react"
import { ConfirmHost, api, cx, useTool } from "@/components/app/kit"
import { Home } from "@/components/app/home"
import { Campaigns } from "@/components/app/campaigns"
import { Inbox, Tasks } from "@/components/app/inbox"
import { Knowledge, Research } from "@/components/app/knowledge"
import { Assistant } from "@/components/app/assistant"
import { Reports } from "@/components/app/reports"
import { Settings } from "@/components/app/settings"
import { LeadTable } from "@/components/app/leads"
import { PageHead } from "@/components/app/kit"

const NAV = [
  { id: "home", label: "Today", icon: HomeIcon },
  { id: "campaigns", label: "Campaigns", icon: Send },
  { id: "leads", label: "Leads", icon: Users },
  { id: "inbox", label: "Inbox", icon: InboxIcon },
  { id: "tasks", label: "Tasks", icon: CheckSquare },
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "research", label: "Research", icon: Building2 },
  { id: "knowledge", label: "Knowledge", icon: BookOpen },
  { id: "assistant", label: "Assistant", icon: Bot },
  { id: "settings", label: "Settings", icon: SettingsIcon },
]

export default function Page() {
  const [me, setMe] = useState<{ email: string; role: string } | null>(null)
  const [path, setPath] = useState("home")
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    void api<{ email: string; role: string }>("/api/me").then(setMe).catch(() => {})
    const sync = () => { setPath(location.hash.slice(1) || "home"); setMenu(false); window.scrollTo(0, 0) }
    sync()
    addEventListener("hashchange", sync)
    return () => removeEventListener("hashchange", sync)
  }, [])
  if (!me) return <div className="airmail h-1.5 animate-pulse" role="status" aria-label="Loading" />
  const go = (to: string) => location.assign(`#${to}`)
  const [head, id] = path.split("/")
  const view = NAV.some((n) => n.id === head) ? head : "home"
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] print:!block">
      <aside className="sticky top-0 hidden h-dvh lg:block print:!hidden"><Sidebar view={view} go={go} email={me.email} /></aside>
      <header className="sticky top-0 z-30 flex items-center gap-3 bg-ink px-3 py-2 text-white lg:hidden print:hidden">
        <button aria-label="Open menu" className="rounded-lg p-2 hover:bg-white/10" onClick={() => setMenu(true)}><MenuIcon className="size-5" /></button>
        <b>{NAV.find((n) => n.id === view)!.label}</b>
      </header>
      <Dialog.Root open={menu} onOpenChange={setMenu}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-64">
            <Dialog.Title className="sr-only">Menu</Dialog.Title>
            <Sidebar view={view} go={(to) => { setMenu(false); go(to) }} email={me.email} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <main className="mx-auto w-full max-w-6xl min-w-0 p-4 sm:p-6 lg:p-8">
        <Health />
        {view === "home" && <Home go={go} />}
        {view === "campaigns" && <Campaigns id={id} go={go} />}
        {view === "leads" && <div className="space-y-5"><PageHead title="Leads" sub="Everyone, across all campaigns" /><LeadTable /></div>}
        {view === "inbox" && <Inbox />}
        {view === "tasks" && <Tasks />}
        {view === "reports" && <Reports />}
        {view === "research" && <Research go={go} />}
        {view === "knowledge" && <Knowledge />}
        {view === "assistant" && <Assistant />}
        {view === "settings" && <Settings admin={me.role === "owner" || me.role === "admin"} />}
      </main>
      <ConfirmHost />
    </div>
  )
}

function Health() {
  const { data } = useTool("get_health", {}, 60000)
  if (!data || data.ok) return null
  return (
    <div role="alert" className="mb-5 space-y-1 rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm print:hidden">
      <p className="font-semibold text-danger">Something needs attention</p>
      {data.problems.map((p: { message: string }) => <p key={p.message} className="break-words">{p.message}</p>)}
    </div>
  )
}

function Sidebar({ view, go, email }: { view: string; go: (to: string) => void; email: string }) {
  const { data: o } = useTool("get_overview", {}, 30000)
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === "dark"
  return (
    <div className="flex h-full flex-col bg-ink text-[#c7cfe2]">
      <div className="px-5 pt-5 pb-4">
        <p className="text-2xl font-extrabold tracking-tight text-white">Jidout</p>
        <div className="airmail mt-2 h-1.5 w-16" aria-hidden />
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
        {NAV.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => go(id)} aria-current={view === id ? "page" : undefined}
            className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium", view === id ? "bg-white/12 text-white" : "hover:bg-white/6 hover:text-white")}>
            <Icon className="size-4" />{label}
            {id === "tasks" && o?.openTasks > 0 && <span className="ml-auto rounded-full bg-[#c4362a] px-1.5 text-xs text-white">{o.openTasks}</span>}
          </button>
        ))}
      </nav>
      <div className="space-y-1 border-t border-white/10 p-3 text-sm">
        <button className="flex w-full items-center gap-3 rounded-lg px-3 py-2 hover:bg-white/6 hover:text-white" onClick={() => setTheme(dark ? "light" : "dark")}>
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}{dark ? "Light mode" : "Dark mode"}
        </button>
        <form action="/auth/logout" method="post">
          <button className="flex w-full items-center gap-3 rounded-lg px-3 py-2 hover:bg-white/6 hover:text-white"><LogOut className="size-4 shrink-0" /><span className="min-w-0 truncate">Sign out {email}</span></button>
        </form>
      </div>
    </div>
  )
}
