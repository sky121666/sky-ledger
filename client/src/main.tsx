import { lazy, Suspense, useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { HashRouter, useMatch } from "react-router-dom"
import { QueryClientProvider, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { useWidgetSync } from "./useWidgetSync"
import { sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { AppContext, client, defaultPreferences, invalidateDomainQueries, monthISO, notify, useApiData } from "@/core"
import { api, isOffline, setActiveSyncUser } from "@/platform/bridge"
import { listenPendingPayments, removePendingPayment, type PendingPayment } from "@/platform/nativePayments"
import { ensureSnapshotOverlay, startSyncLoop } from "@/platform/syncQueue"
import { PullToRefresh } from "@/components/bento"
import { Button } from "@/components/ui"
import type { AuthStatus, Preferences } from "@/types/api"
import { Navigation } from "./Navigation"
import { applyThemeDom, prefetchPrimaryRoutes, readBootPrefs, readHideOverride, writeBootPrefs, writeHideOverride } from "@/lib/bootCache"
import { clearPendingPrefs, hasPendingPrefs, pendingPrefsRevision, readPendingPrefs, stagePendingPrefs, syncPreferences } from "@/lib/prefsSync"
import { PendingPaymentsBanner, LazyQuick, useQuickDialog } from "@/features/ledger"
import { BookNotice } from "@/features/books"
import { App, AppRoutes, type ShellProps } from "./AppRoutes"
import "./style.css"

const CommandPalette = lazy(() => import("@/components/bento/CommandPalette").then((m) => ({ default: m.CommandPalette })))
const media = matchMedia("(prefers-color-scheme: dark)")

function Shell({ user, verified, shortcut }: ShellProps) {
  useState(() => { setActiveSyncUser(user); ensureSnapshotOverlay(); return 0 })
  const { data, isPlaceholderData } = useQuery<Preferences>({
    queryKey: ["preferences"],
    placeholderData: () => {
      const boot = readBootPrefs() ?? defaultPreferences
      const pendingPatch = readPendingPrefs()
      return pendingPatch ? { ...boot, ...pendingPatch } : boot
    },
    queryFn: syncPreferences,
  })
  const [local, setLocal] = useState<Partial<Preferences>>()
  const { quickState, openQuick, openPendingPayment, editTransaction, closeQuick } = useQuickDialog()
  const [cmdOpen, setCmdOpen] = useState(false)
  const [systemDark, setSystemDark] = useState(media.matches)
  const hideOverride = readHideOverride()
  const pendingPatch = readPendingPrefs()
  const hidden = hideOverride && local?.hide_amounts !== false && pendingPatch?.hide_amounts !== false
  const prefs = useMemo(() => {
    const merged = { ...(data ?? defaultPreferences), ...pendingPatch, ...local }
    return hidden ? { ...merged, hide_amounts: true } : merged
  }, [data, pendingPatch, local, hidden])
  const prefsRef = useRef(prefs)
  useLayoutEffect(() => { prefsRef.current = prefs }, [prefs])
  const dark = prefs.color_mode === "system" ? systemDark : prefs.color_mode === "dark"
  useEffect(() => {
    if (!verified || !shortcut) return
    shortcut.consume()
    openQuick(undefined, shortcut.mode === "ai" && prefsRef.current.ai_enabled !== false)
  }, [verified, shortcut, openQuick])
  const [payments, setPayments] = useState<PendingPayment[]>([])
  useEffect(() => verified ? listenPendingPayments(user, setPayments) : undefined, [verified, user])
  const dismissPayment = useCallback((hash: string) => setPayments(removePendingPayment(user, hash)), [user])
  const atHome = !!useMatch("/")

  useApiData("accounts")
  useApiData("categories?type=expense")
  useApiData("categories?type=income")
  useApiData("tags")

  useEffect(() => {
    if (data && !isPlaceholderData && !local && !hasPendingPrefs()) writeBootPrefs(data)
  }, [data, isPlaceholderData, local])

  useWidgetSync(prefs.hide_amounts, verified && !hideOverride && !isPlaceholderData && data?.hide_amounts === false)
  const hideRevision = useRef(0)
  const pending = useRef(Promise.resolve())
  const update = useCallback((patch: Partial<Preferences>) => {
    if (patch.hide_amounts === true) {
      hideRevision.current++
      writeHideOverride(true)
    }
    const revision = hideRevision.current
    const pendingRev = pendingPrefsRevision()
    const next = { ...prefsRef.current, ...patch }
    prefsRef.current = next
    setLocal(next)
    writeBootPrefs(next)
    const version = sessionVersion()
    const current = () => sessionCurrent() && sessionVersion() === version && client.getQueryData<AuthStatus>(["status"])?.user?.id === user
    pending.current = pending.current.then(async () => {
      let fallback: Partial<Preferences> | undefined
      try {
        if (!current()) return
        const saved = await api("auth/preferences", "PUT", next)
        if (!current()) return
        clearPendingPrefs(pendingRev)
        if (patch.hide_amounts === false && saved.hide_amounts === false && !isOffline() && revision === hideRevision.current) writeHideOverride(false)
        void client.cancelQueries({ queryKey: ["preferences"] })
        client.setQueryData(["preferences"], saved)
      } catch (e) {
        if (e instanceof TypeError) {
          stagePendingPrefs(patch)
          fallback = next
          if (current()) toast.message("已暂存本机，联网后同步", { id: "prefs-sync-offline" })
        } else {
          if (next.hide_amounts) fallback = { hide_amounts: true }
          if (current()) notify(e instanceof Error ? e.message : String(e))
        }
      } finally {
        setLocal((p) => (p === next ? fallback : p))
      }
    })
  }, [user])

  useLayoutEffect(() => {
    applyThemeDom({ mode: prefs.color_mode, theme: prefs.theme, accent: prefs.accent, dark, title: prefs.brand_title, icon: prefs.brand_icon })
  }, [prefs.color_mode, prefs.theme, prefs.accent, prefs.brand_title, prefs.brand_icon, dark])
  useEffect(() => (verified ? prefetchPrimaryRoutes(client, monthISO()) : undefined), [verified])

  useEffect(() => {
    const onTheme = () => setSystemDark(media.matches)
    const onOnline = () => {
      if (!verified || !hasPendingPrefs()) return
      const rev = pendingPrefsRevision()
      pending.current = pending.current.then(async () => {
        try {
          const saved = await syncPreferences()
          if (pendingPrefsRevision() === rev) {
            client.setQueryData(["preferences"], saved)
            setLocal(undefined)
          }
        } catch {
          // 仍离线时保留本地待同步补丁，等待下次联网重放。
        }
      })
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setCmdOpen((v) => !v)
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "n") {
        const el = e.target instanceof Element ? e.target : null
        if (el?.closest('input,textarea,select,[contenteditable="true"]') || document.querySelector('[data-slot="dialog-content"],[data-slot="drawer-content"]')) return
        e.preventDefault()
        openQuick()
      }
    }
    const stopSync = verified ? startSyncLoop(user, client, () => invalidateDomainQueries("transactions")) : undefined
    media.addEventListener("change", onTheme)
    window.addEventListener("online", onOnline)
    window.addEventListener("keydown", onKey)
    return () => {
      stopSync?.()
      media.removeEventListener("change", onTheme)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("keydown", onKey)
    }
  }, [verified, user, openQuick])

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

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <HashRouter><App Shell={Shell} /></HashRouter>
  </QueryClientProvider>,
)
