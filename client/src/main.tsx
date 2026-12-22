import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter, Navigate, Route, Routes, useMatch } from "react-router-dom"
import { QueryClientProvider, useQuery } from "@tanstack/react-query"
import { SessionBoundary } from "./SessionBoundary"
import { sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { AppContext, client, defaultPreferences, invalidateDomainQueries, monthISO, notify, run, useApiData } from "@/core"
import { api, clearAuthSnapshot, clearAuthToken, mobile, native, onQuick, server, setActiveSyncUser, syncWidgetBundle, unlock } from "@/platform/bridge"
import { listenPendingPayments, removePendingPayment, type PendingPayment } from "@/platform/nativePayments"
import { clearSyncMemory, ensureSnapshotOverlay, startSyncLoop } from "@/platform/syncQueue"
import { Button, useDelayedFlag } from "@/components/ui"
import { CommandPalette } from "@/components/bento/CommandPalette"
import { Identity, LockScreen, readSetupStep, SetupWizard, writeSetupStep } from "@/features/identity"
import { Workspace } from "@/features/workspace"
import type { AuthStatus, Preferences, WidgetsBundle } from "@/types/api"
import { Navigation } from "./Navigation"
import { applyThemeDom, clearBootSession, prefetchPrimaryRoutes, readBootAuth, readBootPrefs, writeBootAuth, writeBootPrefs } from "@/lib/bootCache"
import { Ledger, PendingPaymentsBanner, Quick, useQuickDialog } from "@/features/ledger"
import { Accounts } from "@/features/accounts"
import { Analytics } from "@/features/analytics"
import { Budgets } from "@/features/budgets"
import { Inventory } from "@/features/inventory"
import { Liabilities } from "@/features/liabilities"
import { Settings } from "@/features/settings"
import { BookNotice, MemberHome, isBookMember } from "@/features/books"
import { ToolPage } from "@/tools/ToolPage"
import "./style.css"

const media = matchMedia("(prefers-color-scheme: dark)")

function Shell({ user, verified }: { user: number; verified: boolean }) {
  useState(() => { setActiveSyncUser(user); ensureSnapshotOverlay(); return 0 })
  const { data, isPlaceholderData } = useQuery<Preferences>({
    queryKey: ["preferences"],
    placeholderData: () => readBootPrefs() ?? defaultPreferences,
    queryFn: () => api("auth/preferences") as Promise<Preferences>,
  })
  const [local, setLocal] = useState<Preferences>()
  const { quickState, openQuick, openPendingPayment, editTransaction, closeQuick } = useQuickDialog()
  const [cmdOpen, setCmdOpen] = useState(false)
  const [systemDark, setSystemDark] = useState(media.matches)
  const prefs = local || data || defaultPreferences
  const dark = prefs.color_mode === "system" ? systemDark : prefs.color_mode === "dark"
  useEffect(() => onQuick((mode) => openQuick(undefined, mode === "ai")), [openQuick])
  const [payments, setPayments] = useState<PendingPayment[]>([])
  useEffect(() => verified ? listenPendingPayments(user, setPayments) : undefined, [verified, user])
  const dismissPayment = useCallback((hash: string) => setPayments(removePendingPayment(user, hash)), [user])
  const pendingPayments = { items: payments, onConfirm: openPendingPayment, onDismiss: dismissPayment }
  const atHome = useMatch("/")

  useApiData("accounts")
  useApiData("categories?type=expense")
  useApiData("categories?type=income")
  useApiData("tags")

  useEffect(() => {
    if (data && !isPlaceholderData && !local) writeBootPrefs(data)
  }, [data, isPlaceholderData, local])

  const bundle = useApiData<WidgetsBundle>(native ? `widgets/bundle?month=${monthISO()}` : "")
  useEffect(() => {
    if (native && verified && !isPlaceholderData && data && bundle?.month) void syncWidgetBundle(prefs.hide_amounts ? null : bundle)
  }, [verified, isPlaceholderData, data, bundle, prefs.hide_amounts])

  const pending = useRef(Promise.resolve())
  const update = useCallback(
    (patch: Partial<Preferences>) => {
      const next = { ...prefs, ...patch }
      setLocal(next)
      writeBootPrefs(next)
      const version = sessionVersion()
      const current = () => sessionCurrent() && sessionVersion() === version && client.getQueryData<AuthStatus>(["status"])?.user?.id === user
      pending.current = pending.current.then(async () => {
        try {
          if (!current()) return
          const saved = await api("auth/preferences", "PUT", next)
          if (current()) client.setQueryData(["preferences"], saved)
        } catch (e) {
          if (current()) notify(e instanceof Error ? e.message : String(e))
        } finally {
          setLocal((p) => (p === next ? undefined : p))
        }
      })
    },
    [prefs, user],
  )

  useLayoutEffect(() => {
    applyThemeDom({ theme: prefs.theme, accent: prefs.accent, dark, title: prefs.brand_title, icon: prefs.brand_icon })
  }, [prefs.theme, prefs.accent, prefs.brand_title, prefs.brand_icon, dark])
  useEffect(() => (verified ? prefetchPrimaryRoutes(client, monthISO()) : undefined), [verified])

  useEffect(() => {
    const onTheme = () => setSystemDark(media.matches)
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setCmdOpen((v) => !v)
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "n") {
        const el = e.target instanceof Element ? e.target : null
        if (el?.closest('input,textarea,select,[contenteditable="true"]') || document.querySelector('[data-slot="dialog-content"]')) return
        e.preventDefault()
        openQuick()
      }
    }
    const stopSync = verified ? startSyncLoop(user, client, () => invalidateDomainQueries("transactions")) : undefined
    media.addEventListener("change", onTheme)
    window.addEventListener("keydown", onKey)
    return () => {
      stopSync?.()
      media.removeEventListener("change", onTheme)
      window.removeEventListener("keydown", onKey)
    }
  }, [verified, user, openQuick])

  if (!data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <Button onClick={() => client.invalidateQueries()}>重新加载偏好</Button>
      </main>
    )
  }

  return (
    <AppContext.Provider value={{ user, prefs, update, quick: openQuick, editTransaction }}>
      <div className={`app-shell${prefs.nav_mode === "rail" ? " rail-shell" : ""}${prefs.nav_mode === "rail" && prefs.rail_collapsed ? " rail-collapsed" : ""}`}>
        <Navigation dark={dark} onOpenCommand={() => setCmdOpen(true)} />
        <main className="sky-main">
          <BookNotice quickOpen={quickState.open} />
          {!atHome && <PendingPaymentsBanner {...pendingPayments} />}
          <Routes>
            <Route path="/" element={<Workspace payments={pendingPayments} />} />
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
        </main>
      </div>
      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} onQuickAdd={openQuick} dark={dark} />
      {quickState.open && (
        <Quick key={quickState.seq} initial={quickState.initial} initialAiOpen={quickState.aiOpen} prefillText={quickState.text}
          onSaved={quickState.pendingHash ? () => dismissPayment(quickState.pendingHash!) : undefined}
          close={closeQuick}
        />
      )}
    </AppContext.Provider>
  )
}

function App() {
  const [locked, setLocked] = useState(mobile && localStorage.bio === "on")
  const [setupStep, setSetupStep] = useState(readSetupStep)
  const { data, isLoading, isPlaceholderData } = useQuery<AuthStatus>({
    queryKey: ["status"],
    placeholderData: () => (!native || server() ? readBootAuth() : undefined),
    queryFn: () => api("auth/status") as Promise<AuthStatus>,
    enabled: !locked && (!native || !!server()),
  })
  const showLoading = useDelayedFlag(isLoading && !data, 240, 360)
  useEffect(() => {
    const onSetup = () => setSetupStep(readSetupStep())
    window.addEventListener("sky-setup-step", onSetup)
    return () => window.removeEventListener("sky-setup-step", onSetup)
  }, [])
  useEffect(() => {
    if (!data || isPlaceholderData) return
    writeBootAuth(data)
    if (!data.authenticated) client.removeQueries({ type: "inactive" })
  }, [data, isPlaceholderData])
  useEffect(() => {
    const expired = () => {
      setActiveSyncUser(0); clearSyncMemory(); clearAuthSnapshot(); clearAuthToken(); writeSetupStep(null); clearBootSession(); void client.cancelQueries({ queryKey: ["status"] }); void syncWidgetBundle(null)
      client.setQueryData<AuthStatus>(["status"], (prev) => ({ initialized: true, authenticated: false, user: null, db_driver: prev?.db_driver, encryption_enabled: prev?.encryption_enabled })); client.removeQueries({ type: "inactive" })
    }
    window.addEventListener("expired", expired)
    return () => window.removeEventListener("expired", expired)
  }, [])
  function content() {
    if (locked) {
      return (
        <LockScreen
          onUnlock={() => run(async () => { if (!(await unlock())) throw Error("验证失败"); setLocked(false) })}
          onFallback={() => { setActiveSyncUser(0); clearSyncMemory(); clearAuthSnapshot(); clearAuthToken(); clearBootSession(); setLocked(false) }}
        />
      )
    }
    if (showLoading) return <main role="status" className="grid min-h-dvh place-items-center text-sm text-[var(--muted)]">正在加载…</main>
    if (isLoading && !data) return <main className="min-h-dvh bg-[var(--bg)]" />
    if (data?.authenticated && data.user && isBookMember()) return <MemberHome user={data.user.id} verified={!isPlaceholderData} />
    if (data?.authenticated && data.user && setupStep) {
      return <SetupWizard step={setupStep} dbDriver={data.db_driver} encryptionEnabled={data.encryption_enabled} onStepChange={writeSetupStep} onFinish={(h) => { writeSetupStep(null); if (h) location.hash = h; void client.invalidateQueries() }} />
    }
    if (data?.authenticated && data.user) return <Shell key={data.user.id} user={data.user.id} verified={!isPlaceholderData} />
    return <Identity initialized={data?.initialized} dbDriver={data?.db_driver} encryptionEnabled={data?.encryption_enabled} />
  }
  return <SessionBoundary status={data}>{content()}</SessionBoundary>
}

if (typeof document !== "undefined") document.addEventListener("touchstart", () => {}, { passive: true })

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <HashRouter>
      <App />
    </HashRouter>
  </QueryClientProvider>,
)
