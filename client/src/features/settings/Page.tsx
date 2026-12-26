import { useEffect, useRef } from "react"
import { Navigate, useSearchParams } from "react-router-dom"
import { PageTopBar } from "@/components/bento"
import { useApp } from "@/core"
import { AppearanceBentoCard, type SettingsSection } from "./AppearanceBentoCard"
import { SettingsDrawerHost } from "./SettingsDrawerHost"
import { SettingsSummaryColumn } from "./SettingsSummaryColumn"

const LEGACY_TOOL_REDIRECTS: Record<string, string> = {
  catalog: "/tools/catalog",
  rules: "/tools/rules",
  webhooks: "/tools/webhooks",
  notifications: "/tools/notifications",
  books: "/tools/books",
  remote: "/tools/remote",
  devices: "/tools/devices",
  extensions: "/tools",
}

const VALID_SECTIONS = new Set<SettingsSection>([
  "theme", "brand", "layout", "ai-provider", "ai-auto", "backup", "account", "server", "about",
])

function resolveSection(params: URLSearchParams, aiEnabled: boolean): SettingsSection | null {
  const direct = params.get("section")
  if (direct && VALID_SECTIONS.has(direct as SettingsSection)) {
    const s = direct as SettingsSection
    return (s === "ai-provider" || s === "ai-auto") && !aiEnabled ? null : s
  }
  const tab = params.get("tab") ?? ""
  if (tab === "home") return "layout"
  if (tab === "data") return "backup"
  if (tab === "account") return "account"
  if (tab === "ai") return aiEnabled ? "ai-provider" : null
  return null
}

export function Settings() {
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const [params, setParams] = useSearchParams()
  const summaryRef = useRef<HTMLDivElement>(null)
  const tab = params.get("tab") ?? ""
  const focus = params.get("focus") ?? ""
  const rawSection = params.get("section") ?? ""
  const focusAi = focus === "ai" || (!aiEnabled && (rawSection === "ai-provider" || rawSection === "ai-auto" || tab === "ai"))

  useEffect(() => {
    if (!focusAi) return
    const toggle = summaryRef.current?.querySelector<HTMLElement>('[aria-label="启用 AI 功能"]')
    if (!toggle) return
    const card = toggle.closest<HTMLElement>('[data-slot="card"]') ?? toggle
    card.scrollIntoView?.({ behavior: "smooth", block: "center" })
    toggle.focus?.()
    card.setAttribute("data-ai-focus", "true")
    card.classList.add("ring-2", "ring-[var(--accent)]", "ring-offset-2")
    const timer = window.setTimeout(() => {
      card.removeAttribute("data-ai-focus")
      card.classList.remove("ring-2", "ring-[var(--accent)]", "ring-offset-2")
    }, 2400)
    return () => {
      window.clearTimeout(timer)
      card.removeAttribute("data-ai-focus")
      card.classList.remove("ring-2", "ring-[var(--accent)]", "ring-offset-2")
    }
  }, [focusAi])

  if (Object.hasOwn(LEGACY_TOOL_REDIRECTS, tab)) {
    return <Navigate to={LEGACY_TOOL_REDIRECTS[tab]} replace />
  }

  const section = resolveSection(params, aiEnabled)

  const openSection = (next: SettingsSection) => {
    const search = new URLSearchParams(params)
    search.delete("tab")
    search.set("section", next)
    setParams(search, { replace: true })
  }

  const closeSection = () => {
    const search = new URLSearchParams(params)
    search.delete("section")
    search.delete("tab")
    setParams(search, { replace: true })
  }

  return (
    <div className="mx-auto w-full max-w-[1040px]">
      <PageTopBar title="设置" />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <AppearanceBentoCard onOpen={openSection} />
        </div>
        <div ref={summaryRef} className="min-w-0 lg:col-span-5">
          <SettingsSummaryColumn onOpen={openSection} />
        </div>
      </div>
      <SettingsDrawerHost section={section} onClose={closeSection} />
    </div>
  )
}
