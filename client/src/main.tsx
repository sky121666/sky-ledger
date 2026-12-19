import { lazy, Suspense, useState, useEffect, useRef } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter, Routes, Route, Navigate } from "react-router-dom"
import { QueryClientProvider, useQuery } from "@tanstack/react-query"
import { client, Context, defaults, useData, month, notify, run } from "./core"
import { api, native, server, mobile, unlock, syncWidgetBundle, flush, onQuick } from "./platform/bridge"
import { Navigation } from "./Navigation"
import { BentoSkeleton, VibeToast } from "@/components/bento/Motion"
import { Identity } from "@/features/identity"
import { Workspace } from "@/features/workspace"
import "./style.css"
const Quick = lazy(() => import("@/features/ledger").then((m) => ({ default: m.Quick })))
const Ledger = lazy(() => import("@/features/ledger").then((m) => ({ default: m.Ledger })))
const Accounts = lazy(() => import("@/features/accounts").then((m) => ({ default: m.Accounts })))
const Analytics = lazy(() => import("@/features/analytics").then((m) => ({ default: m.Analytics })))
const Budgets = lazy(() => import("@/features/budgets").then((m) => ({ default: m.Budgets })))
const Inventory = lazy(() => import("@/features/inventory").then((m) => ({ default: m.Inventory })))
const Liabilities = lazy(() => import("@/features/liabilities").then((m) => ({ default: m.Liabilities })))
const Settings = lazy(() => import("@/features/settings").then((m) => ({ default: m.Settings })))
const pages = {
  "/": Workspace,
  ledger: Ledger,
  accounts: Accounts,
  analytics: Analytics,
  budgets: Budgets,
  inventory: Inventory,
  liabilities: Liabilities,
  settings: Settings,
}
const media = matchMedia("(prefers-color-scheme: dark)")
function Shell({ user }: { user: number }) {
  const { data, isLoading } = useQuery({ queryKey: ["preferences"], queryFn: () => api("auth/preferences") })
  const [local, set] = useState<typeof defaults>(),
    [open, show] = useState(false),
    [system, change] = useState(media.matches)
  const prefs = local || data || defaults,
    dark = prefs.color_mode === "system" ? system : prefs.color_mode === "dark"
  // Keep the editor and its reference data available after a network drop.
  useData("accounts")
  useData("categories?type=expense")
  useData("categories?type=income")
  useData("tags")
  useEffect(() => {
    void import("@/features/ledger").catch(() => undefined)
  }, [])
  const bundle = useData(native ? "widgets/bundle?month=" + month() : "")
  useEffect(() => {
    if (native && data && bundle.month) void syncWidgetBundle(prefs.hide_amounts ? null : bundle)
  }, [data, bundle, prefs.hide_amounts])
  const pending = useRef(Promise.resolve())
  function update(patch: Partial<typeof defaults>) {
    const next = { ...prefs, ...patch }
    set(next)
    pending.current = pending.current.then(async () => {
      try {
        client.setQueryData(["preferences"], await api("auth/preferences", "PUT", next))
      } catch (e) {
        set((v) => (v === next ? undefined : v))
        notify(String(e))
      }
    })
  }
  useEffect(() => {
    Object.assign(document.documentElement.dataset, { theme: prefs.theme, accent: prefs.accent, dark: String(dark) })
    document.title = prefs.brand_title
  }, [prefs, dark])
  useEffect(() => {
    const theme = () => change(media.matches),
      quick = () => show(true)
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        quick()
      }
    }
    const sync = () =>
      flush(user)
        .then(() => client.invalidateQueries())
        .catch(() => notify("离线记录尚未同步，联网后重试"))
    if (navigator.onLine) void sync()
    const stop = onQuick(quick)
    window.addEventListener("online", sync)
    media.addEventListener("change", theme)
    window.addEventListener("keydown", key)
    return () => {
      stop?.()
      window.removeEventListener("online", sync)
      media.removeEventListener("change", theme)
      window.removeEventListener("keydown", key)
    }
  }, [user])
  if (isLoading)
    return (
      <main>
        <BentoSkeleton />
      </main>
    )
  if (!data)
    return (
      <main>
        <button onClick={() => client.invalidateQueries()}>重新加载偏好</button>
      </main>
    )
  return (
    <Context.Provider value={{ user, prefs, update, quick: () => show(true) }}>
      <div className={prefs.nav_mode + " app-shell"}>
        <Navigation dark={dark} />
        <main>
          <Suspense fallback={<BentoSkeleton compact />}>
            <Routes>
              {Object.entries(pages).map(([path, Page]) => (
                <Route key={path} path={path} element={<Page />} />
              ))}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      {open && (
        <Suspense fallback={null}>
          <Quick close={() => show(false)} />
        </Suspense>
      )}
    </Context.Provider>
  )
}
function App() {
  const [message, set] = useState(""),
    [locked, lock] = useState(mobile && localStorage.bio === "on")
  const timerRef = useRef<number>(0)
  const startTimer = () => {
    clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => set(""), 3800)
  }
  const { data, isLoading } = useQuery({
    queryKey: ["status"],
    queryFn: () => api("auth/status"),
    enabled: !locked && (!native || !!server()),
  })
  useEffect(() => {
    const alert = (e: Event) => {
      set((e as CustomEvent).detail)
      startTimer()
    }
    const expired = () => {
      sessionStorage.removeItem("token")
      void syncWidgetBundle(null)
      client.setQueryData(["status"], { initialized: true, authenticated: false })
      client.removeQueries({ type: "inactive" })
    }
    window.addEventListener("notice", alert)
    window.addEventListener("expired", expired)
    return () => {
      clearTimeout(timerRef.current)
      window.removeEventListener("notice", alert)
      window.removeEventListener("expired", expired)
    }
  }, [])
  return (
    <>
      {locked ? (
        <main className="auth">
          <button
            onClick={() =>
              run(async () => {
                if (!(await unlock())) throw Error("验证失败")
                lock(false)
              })
            }
          >
            生物识别解锁
          </button>
          <button
            onClick={() => {
              sessionStorage.removeItem("token")
              lock(false)
            }}
          >
            使用密码登录
          </button>
        </main>
      ) : isLoading ? (
        <main>
          <BentoSkeleton />
        </main>
      ) : data?.authenticated ? (
        <Shell user={data.user.id} />
      ) : (
        <Identity initialized={data?.initialized} />
      )}
      <VibeToast message={message} onPause={() => clearTimeout(timerRef.current)} onResume={startTimer} />
    </>
  )
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <HashRouter>
      <App />
    </HashRouter>
  </QueryClientProvider>,
)
