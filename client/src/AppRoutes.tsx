import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react"
import { Navigate, Route, Routes } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { SessionBoundary } from "./SessionBoundary"
import { useWidgetSession } from "./useWidgetSync"
import { principalId, serverReady, sessionCurrent } from "@/platform/bookSession"
import { client, notify, run } from "@/core"
import { api, mobile, onPairingUrl, onQuick, unlock } from "@/platform/bridge"
import { useDelayedFlag } from "@/components/ui"
import { clearLocalSession, Identity, LockScreen, readSetupStep, SetupWizard, writeSetupStep } from "@/features/identity"
import { Workspace } from "@/features/workspace"
import { isBookMember } from "@/features/books"
import type { PendingPaymentsProps } from "@/features/ledger"
import type { AuthStatus } from "@/types/api"
import { readBootAuth, writeBootAuth } from "@/lib/bootCache"

// 两个 Page 还静态转出 Quick 和 AiProviderCard。为路由单独生成入口，共享组件仍复用原模块。
const loadLedger = import.meta.glob<typeof import("@/features/ledger").Ledger>("./features/ledger/Page.tsx", { query: "?route", import: "Ledger" })
const Ledger = lazy(() => loadLedger["./features/ledger/Page.tsx"]().then(page => ({ default: page })))
const Accounts = lazy(() => import("@/features/accounts").then(m => ({ default: m.Accounts })))
const Analytics = lazy(() => import("@/features/analytics").then(m => ({ default: m.Analytics })))
const Budgets = lazy(() => import("@/features/budgets").then(m => ({ default: m.Budgets })))
const loadInventory = import.meta.glob<typeof import("@/features/inventory").Inventory>("./features/inventory/Page.tsx", { query: "?route", import: "Inventory" })
const Inventory = lazy(() => loadInventory["./features/inventory/Page.tsx"]().then(page => ({ default: page })))
const Liabilities = lazy(() => import("@/features/liabilities").then(m => ({ default: m.Liabilities })))
const loadSettings = import.meta.glob<typeof import("@/features/settings").Settings>("./features/settings/Page.tsx", { query: "?route", import: "Settings" })
const Settings = lazy(() => loadSettings["./features/settings/Page.tsx"]().then(page => ({ default: page })))
const ToolPage = lazy(() => import("@/tools/ToolPage").then(m => ({ default: m.ToolPage })))
const loadMemberHome = import.meta.glob<typeof import("@/features/books").MemberHome>("./features/books/MemberHome.tsx", { query: "?route", import: "MemberHome" })
const MemberHome = lazy(() => loadMemberHome["./features/books/MemberHome.tsx"]().then(page => ({ default: page })))
const fallback = <div role="status" className="min-h-[40vh]" />

export function AppRoutes({ payments }: { payments: PendingPaymentsProps }) {
  return (
    <Suspense fallback={fallback}>
      <Routes>
        <Route path="/" element={<Workspace payments={payments} />} />
        <Route path="/ledger" element={<Ledger />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/budgets" element={<Budgets />} />
        <Route path="/inventory" element={<Inventory />} />
        <Route path="/liabilities" element={<Liabilities />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/tools/*" element={<ToolPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

type Shortcut = { mode: "ai" | "quick"; consume: () => void }
export type ShellProps = { user: number; verified: boolean; shortcut?: Shortcut }

export function App({ Shell }: { Shell: ComponentType<ShellProps> }) {
  const [locked, setLocked] = useState(mobile && localStorage.bio === "on")
  const [setupStep, setSetupStep] = useState(readSetupStep)
  const [shortcut, setShortcut] = useState<Shortcut>()
  const authRef = useRef<boolean | undefined>(undefined)
  useEffect(() => onQuick(mode => {
    if (sessionCurrent() && !isBookMember()) setShortcut({ mode, consume: () => setShortcut(undefined) })
  }), [])
  useEffect(() => onPairingUrl(() => {
    const loggedIn = authRef.current ?? Boolean(principalId())
    if (!sessionCurrent() || !loggedIn) return false
    notify("当前已登录；如需配对其他账号，请先退出当前账号")
    return true
  }), [])
  useEffect(() => {
    if (!mobile) return
    let hidden = false
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (localStorage.bio === "on") hidden = true
        return
      }
      if (hidden && document.visibilityState === "visible") {
        hidden = false
        if (localStorage.bio === "on") setLocked(true)
      }
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [])
  const { data, error, isLoading, isPlaceholderData } = useQuery<AuthStatus>({
    queryKey: ["status"],
    placeholderData: () => (serverReady() ? readBootAuth() : undefined),
    queryFn: () => api("auth/status") as Promise<AuthStatus>,
    enabled: !locked && serverReady(),
  })
  authRef.current = data?.authenticated
  const showLoading = useDelayedFlag(isLoading && !data, 240, 360)
  useWidgetSession(locked, isLoading, data)
  useEffect(() => {
    const onSetup = () => setSetupStep(readSetupStep())
    window.addEventListener("sky-setup-step", onSetup)
    return () => window.removeEventListener("sky-setup-step", onSetup)
  }, [])
  useEffect(() => {
    if (!data || isPlaceholderData) return
    if (isBookMember()) setShortcut(undefined)
    writeBootAuth(data)
    if (!data.authenticated) client.removeQueries({ type: "inactive" })
  }, [data, isPlaceholderData])
  useEffect(() => {
    const expired = () => { clearLocalSession(); writeSetupStep(null) }
    window.addEventListener("expired", expired)
    return () => window.removeEventListener("expired", expired)
  }, [])
  function content() {
    if (locked) {
      return (
        <LockScreen
          onUnlock={() => run(async () => { if (!(await unlock())) throw Error("验证失败"); setLocked(false) })}
          onFallback={() => { clearLocalSession(); void client.resetQueries({ queryKey: ["status"] }); setLocked(false) }}
        />
      )
    }
    if (showLoading) return <main role="status" className="grid min-h-dvh place-items-center text-sm text-[var(--muted)]">正在加载…</main>
    if (isLoading && !data) return <main className="min-h-dvh bg-[var(--bg)]" />
    if (data?.authenticated && data.user && isBookMember()) return (
      <Suspense fallback={fallback}><MemberHome user={data.user.id} verified={!isPlaceholderData} /></Suspense>
    )
    if (data?.authenticated && data.user && setupStep) {
      return (
        <SetupWizard
          step={setupStep}
          dbDriver={data.db_driver}
          encryptionEnabled={data.encryption_enabled}
          jwtSecretPersistent={data.jwt_secret_persistent}
          secureTransport={data.secure_transport}
          onStepChange={writeSetupStep}
          onFinish={(h) => { writeSetupStep(null); if (h) location.hash = h; void client.invalidateQueries() }}
        />
      )
    }
    if (data?.authenticated && data.user) return <Shell key={data.user.id} user={data.user.id} verified={!isPlaceholderData} shortcut={shortcut} />
    return <Identity initialized={data?.initialized} dbDriver={data?.db_driver} encryptionEnabled={data?.encryption_enabled} statusError={error instanceof Error ? error.message : undefined} />
  }
  return <SessionBoundary status={data}>{content()}</SessionBoundary>
}
