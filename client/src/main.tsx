import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter, Navigate, Route, Routes } from "react-router-dom"
import { QueryClientProvider, useQuery } from "@tanstack/react-query"
import { Toaster } from "sonner"
import { AppContext, client, defaultPreferences, monthISO, notify, run, useApiData } from "@/core"
import { api, flush, mobile, native, onQuick, server, syncWidgetBundle, unlock } from "@/platform/bridge"
import { Button, ConfirmProvider, TipProvider } from "@/components/ui"
import { BentoSkeleton, CommandPalette } from "@/components/bento"
import { Identity, LockScreen } from "@/features/identity"
import { Workspace } from "@/features/workspace"
import type { AuthStatus, Preferences, WidgetsBundle } from "@/types/api"
import { Navigation } from "./Navigation"
import "./style.css"

const Quick = lazy(() => import("@/features/ledger").then((m) => ({ default: m.Quick })))
const Ledger = lazy(() => import("@/features/ledger").then((m) => ({ default: m.Ledger })))
const Accounts = lazy(() => import("@/features/accounts").then((m) => ({ default: m.Accounts })))
const Analytics = lazy(() => import("@/features/analytics").then((m) => ({ default: m.Analytics })))
const Budgets = lazy(() => import("@/features/budgets").then((m) => ({ default: m.Budgets })))
const Inventory = lazy(() => import("@/features/inventory").then((m) => ({ default: m.Inventory })))
const Liabilities = lazy(() => import("@/features/liabilities").then((m) => ({ default: m.Liabilities })))
const Settings = lazy(() => import("@/features/settings").then((m) => ({ default: m.Settings })))

const routes = [
  ["/", Workspace],
  ["/ledger", Ledger],
  ["/accounts", Accounts],
  ["/analytics", Analytics],
  ["/budgets", Budgets],
  ["/inventory", Inventory],
  ["/liabilities", Liabilities],
  ["/settings", Settings],
] as const

const media = matchMedia("(prefers-color-scheme: dark)")

function Shell({ user }: { user: number }) {
  const { data, isLoading } = useQuery<Preferences>({
    queryKey: ["preferences"],
    queryFn: () => api("auth/preferences") as Promise<Preferences>,
  })
  const [local, setLocal] = useState<Preferences>()
  const [quickState, setQuickState] = useState<{ open: boolean; text?: string; seq: number }>({ open: false, seq: 0 })
  const [cmdOpen, setCmdOpen] = useState(false)
  const [systemDark, setSystemDark] = useState(media.matches)

  const prefs = local || data || defaultPreferences
  const dark = prefs.color_mode === "system" ? systemDark : prefs.color_mode === "dark"
  const openQuick = useCallback((text?: string) => {
    setQuickState((p) => ({ open: true, text, seq: p.seq + 1 }))
  }, [])

  useApiData("accounts")
  useApiData("categories?type=expense")
  useApiData("categories?type=income")
  useApiData("tags")

  useEffect(() => {
    void import("@/features/ledger").catch(() => undefined)
  }, [])

  const bundle = useApiData<WidgetsBundle>(native ? `widgets/bundle?month=${monthISO()}` : "")
  useEffect(() => {
    if (native && data && bundle?.month) void syncWidgetBundle(prefs.hide_amounts ? null : bundle)
  }, [data, bundle, prefs.hide_amounts])

  const pending = useRef(Promise.resolve())
  const update = useCallback(
    (patch: Partial<Preferences>) => {
      const next = { ...prefs, ...patch }
      setLocal(next)
      pending.current = pending.current.then(async () => {
        try {
          client.setQueryData(["preferences"], await api("auth/preferences", "PUT", next))
        } catch (e) {
          setLocal((p) => (p === next ? undefined : p))
          notify(e instanceof Error ? e.message : String(e))
        }
      })
    },
    [prefs],
  )

  useEffect(() => {
    Object.assign(document.documentElement.dataset, { theme: prefs.theme, accent: prefs.accent, dark: String(dark) })
    document.title = prefs.brand_title
  }, [prefs, dark])

  useEffect(() => {
    const onTheme = () => setSystemDark(media.matches)
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setCmdOpen((v) => !v)
      }
    }
    const sync = () =>
      flush(user)
        .then(() => client.invalidateQueries())
        .catch(() => notify("离线记录尚未同步，联网后重试"))
    if (navigator.onLine) void sync()
    const stop = onQuick(() => openQuick())
    window.addEventListener("online", sync)
    media.addEventListener("change", onTheme)
    window.addEventListener("keydown", onKey)
    return () => {
      stop?.()
      window.removeEventListener("online", sync)
      media.removeEventListener("change", onTheme)
      window.removeEventListener("keydown", onKey)
    }
  }, [user, openQuick])

  if (isLoading) return <main className="sky-main"><BentoSkeleton /></main>
  if (!data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <Button onClick={() => client.invalidateQueries()}>重新加载偏好</Button>
      </main>
    )
  }

  return (
    <AppContext.Provider value={{ user, prefs, update, quick: openQuick }}>
      <div className={`${prefs.nav_mode === "rail" ? "rail-shell " : ""}app-shell`}>
        <Navigation dark={dark} onOpenCommand={() => setCmdOpen(true)} />
        <main className="sky-main">
          <Suspense fallback={<BentoSkeleton compact />}>
            <Routes>
              {routes.map(([path, Page]) => (
                <Route key={path} path={path} element={<Page />} />
              ))}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} onQuickAdd={openQuick} dark={dark} />
      {quickState.open && (
        <Suspense fallback={null}>
          <Quick
            key={quickState.seq}
            prefillText={quickState.text}
            close={() => setQuickState((p) => ({ ...p, open: false }))}
          />
        </Suspense>
      )}
    </AppContext.Provider>
  )
}

function App() {
  const [locked, setLocked] = useState(mobile && localStorage.bio === "on")
  const { data, isLoading } = useQuery<AuthStatus>({
    queryKey: ["status"],
    queryFn: () => api("auth/status") as Promise<AuthStatus>,
    enabled: !locked && (!native || !!server()),
  })

  useEffect(() => {
    const expired = () => {
      sessionStorage.removeItem("token")
      void syncWidgetBundle(null)
      client.setQueryData(["status"], { initialized: true, authenticated: false, user: null })
      client.removeQueries({ type: "inactive" })
    }
    window.addEventListener("expired", expired)
    return () => window.removeEventListener("expired", expired)
  }, [])

  if (locked) {
    return (
      <LockScreen
        onUnlock={() =>
          run(async () => {
            if (!(await unlock())) throw Error("验证失败")
            setLocked(false)
          })
        }
        onFallback={() => {
          sessionStorage.removeItem("token")
          setLocked(false)
        }}
      />
    )
  }
  if (isLoading) return <main className="sky-main"><BentoSkeleton /></main>
  if (data?.authenticated && data.user) return <Shell user={data.user.id} />
  return <Identity initialized={data?.initialized} />
}

if (typeof document !== "undefined") document.addEventListener("touchstart", () => {}, { passive: true })

const toastClass =
  "rounded-[16px] border border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-pop)] text-[13.5px] font-medium"

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <HashRouter>
      <ConfirmProvider>
        <TipProvider>
          <App />
        </TipProvider>
        <Toaster
          offset="calc(env(safe-area-inset-top) + 12px)"
          mobileOffset="calc(env(safe-area-inset-top) + 12px)"
          position="top-center"
          richColors={false}
          toastOptions={{ className: toastClass }}
        />
      </ConfirmProvider>
    </HashRouter>
  </QueryClientProvider>,
)
