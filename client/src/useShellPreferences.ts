import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { useWidgetSync } from "./useWidgetSync"
import { sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { client, defaultPreferences, invalidateDomainQueries, monthISO, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { pullSyncDelta, startDeltaSyncLoop } from "@/platform/deltaSync"
import { subscribeLocalEvents } from "@/platform/localEvents"
import { platform } from "@/platform/platformBridge"
import { startSyncLoop } from "@/platform/syncQueue"
import type { AuthStatus, Preferences } from "@/types/api"
import { applyThemeDom, prefetchPrimaryRoutes, readBootPrefs, readHideOverride, writeBootPrefs, writeHideOverride } from "@/lib/bootCache"
import { clearPendingPrefs, hasPendingPrefs, pendingPrefsRevision, readPendingPrefs, stagePendingPrefs, syncPreferences } from "@/lib/prefsSync"

const media = matchMedia("(prefers-color-scheme: dark)")

export function useShellPreferences(
  user: number,
  verified: boolean,
  openQuick: (text?: string, aiOpen?: boolean) => void,
  onToggleCmd: () => void,
) {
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
    applyThemeDom({ mode: prefs.color_mode, theme: prefs.theme, accent: prefs.accent, colorTheme: prefs.color_theme, dark, title: prefs.brand_title, icon: prefs.brand_icon })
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
        onToggleCmd()
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "n") {
        const el = e.target instanceof Element ? e.target : null
        if (el?.closest('input,textarea,select,[contenteditable="true"]') || document.querySelector('[data-slot="dialog-content"],[data-slot="drawer-content"]')) return
        e.preventDefault()
        openQuick()
      }
    }
    const stopSync = verified
      ? startSyncLoop(user, client, () => invalidateDomainQueries("transactions"), () => pullSyncDelta(client))
      : undefined
    const stopDelta = verified ? startDeltaSyncLoop(user, client) : undefined
    const stopLocalEvents = verified && platform.isLocalCoreMode() ? subscribeLocalEvents(client) : undefined
    media.addEventListener("change", onTheme)
    window.addEventListener("online", onOnline)
    window.addEventListener("keydown", onKey)
    return () => {
      stopSync?.()
      stopDelta?.()
      stopLocalEvents?.()
      media.removeEventListener("change", onTheme)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("keydown", onKey)
    }
  }, [verified, user, openQuick, onToggleCmd])

  return { data, prefs, prefsRef, dark, update }
}
