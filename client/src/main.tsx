import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter, useMatch } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { AppContext, client, useApiData } from "@/core"
import { setActiveSyncUser } from "@/platform/bridge"
import { initSafeAreaInsets } from "@/platform/platformBridge"
import { listenPendingPayments, removePendingPayment, type PendingPayment } from "@/platform/nativePayments"
import { ensureSnapshotOverlay } from "@/platform/syncQueue"
import { PullToRefresh } from "@/components/bento"
import { Button } from "@/components/ui"
import { Navigation } from "./Navigation"
import { NotificationCenterDrawer } from "./NotificationCenterDrawer"
import { PendingPaymentsBanner, LazyQuick, useQuickDialog } from "@/features/ledger"
import { BookNotice } from "@/features/books"
import { App, AppRoutes, type ShellProps } from "./AppRoutes"
import { useShellPreferences } from "./useShellPreferences"
import "./style.css"

const CommandPalette = lazy(() => import("@/components/bento/CommandPalette").then((m) => ({ default: m.CommandPalette })))

function Shell({ user, verified, shortcut }: ShellProps) {
  useState(() => { setActiveSyncUser(user); ensureSnapshotOverlay(); return 0 })
  const { quickState, openQuick, openPendingPayment, editTransaction, closeQuick } = useQuickDialog()
  const [cmdOpen, setCmdOpen] = useState(false)
  const toggleCmd = useCallback(() => setCmdOpen((v) => !v), [])
  const { data, prefs, prefsRef, dark, update } = useShellPreferences(user, verified, openQuick, toggleCmd)

  useEffect(() => {
    if (!verified || !shortcut) return
    shortcut.consume()
    openQuick(undefined, shortcut.mode === "ai" && prefsRef.current.ai_enabled !== false)
  }, [verified, shortcut, openQuick, prefsRef])

  const [payments, setPayments] = useState<PendingPayment[]>([])
  useEffect(() => verified ? listenPendingPayments(user, setPayments) : undefined, [verified, user])
  const dismissPayment = useCallback((hash: string) => setPayments(removePendingPayment(user, hash)), [user])
  const atHome = !!useMatch("/")

  useApiData("accounts")
  useApiData("categories?type=expense")
  useApiData("categories?type=income")
  useApiData("tags")

  const context = useMemo(() => ({ user, prefs, update, quick: openQuick, editTransaction }),
    [user, prefs, update, openQuick, editTransaction])
  const content = useMemo(() => {
    const pendingPayments = { items: payments, onConfirm: openPendingPayment, onDismiss: dismissPayment }
    return (
      <div className={`app-shell${prefs.nav_mode === "rail" ? " rail-shell" : ""}${prefs.nav_mode === "rail" && prefs.rail_collapsed ? " rail-collapsed" : ""}`}>
        <Navigation dark={dark} onOpenCommand={() => setCmdOpen(true)} />
        <main className="sky-main">
          <PullToRefresh />
          <BookNotice quickOpen={quickState.open} />
          {!atHome && <PendingPaymentsBanner {...pendingPayments} />}
          <AppRoutes payments={pendingPayments} />
        </main>
        <NotificationCenterDrawer payments={pendingPayments} />
      </div>
    )
  }, [payments, openPendingPayment, dismissPayment, prefs.nav_mode, prefs.rail_collapsed, dark, quickState.open, atHome])

  if (!data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <Button onClick={() => client.invalidateQueries()}>重新加载偏好</Button>
      </main>
    )
  }

  return (
    <AppContext.Provider value={context}>
      {content}
      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} onQuickAdd={openQuick} dark={dark} />
        </Suspense>
      )}
      {quickState.open && (
        <Suspense fallback={null}>
          <LazyQuick key={quickState.seq} initial={quickState.initial} initialAiOpen={quickState.aiOpen} prefillText={quickState.text}
            onSaved={quickState.pendingHash ? () => dismissPayment(quickState.pendingHash!) : undefined}
            close={closeQuick}
          />
        </Suspense>
      )}
    </AppContext.Provider>
  )
}

if (typeof document !== "undefined") document.addEventListener("touchstart", () => {}, { passive: true })
initSafeAreaInsets()
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault()
    const key = "sky:preload-reload"
    const last = Number(sessionStorage.getItem(key) || 0)
    if (Date.now() - last > 15_000) {
      sessionStorage.setItem(key, String(Date.now()))
      window.location.reload()
    }
  })
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <HashRouter><App Shell={Shell} /></HashRouter>
  </QueryClientProvider>,
)
