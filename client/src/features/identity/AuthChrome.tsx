import { useEffect, useState, type PointerEvent, type ReactNode } from "react"
import { Moon, Sun } from "lucide-react"
import { Button, Tip } from "@/components/ui"
import { applyThemeDom } from "@/lib/bootCache"
import { cn } from "@/lib/utils"
import type { Preferences } from "@/types/api"
import { writeAppearancePatch } from "./api"

type AccentId = Preferences["accent"]
type ThemeId = Preferences["theme"]

const ACCENTS: ReadonlyArray<{ id: AccentId; label: string; dotClass: string }> = [
  { id: "emerald", label: "主色：翡翠", dotClass: "bg-[#10b981]" },
  { id: "indigo", label: "主色：靛蓝", dotClass: "bg-[#6366f1]" },
  { id: "mono", label: "主色：纯墨", dotClass: "bg-[var(--ink)]" },
]

function readDomAppearance(): { dark: boolean; theme: ThemeId; accent: AccentId } {
  if (typeof document === "undefined") {
    return { dark: false, theme: "stone", accent: "emerald" }
  }
  const ds = document.documentElement.dataset
  return {
    dark: ds.dark === "true",
    theme: ds.theme === "zinc" ? "zinc" : "stone",
    accent: ds.accent === "indigo" ? "indigo" : ds.accent === "mono" ? "mono" : "emerald",
  }
}

export function LedgerMark() {
  return (
    <div className="mx-auto grid size-14 place-items-center rounded-[18px] border border-[var(--edge)] bg-[var(--slot)] p-1.5 shadow-[var(--shadow-card)] sky-squircle">
      <div className="grid size-full place-items-center rounded-[13px] btn-keycap">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="3"
            y="3.5"
            width="18"
            height="17"
            rx="5.5"
            stroke="var(--ink)"
            strokeWidth="1.75"
          />
          <path d="M9.5 3.5v17M9.5 12H21" stroke="var(--ink)" strokeWidth="1.75" />
          <circle cx="15.25" cy="7.75" r="1.35" fill="var(--accent)" />
        </svg>
      </div>
    </div>
  )
}

function AppearanceCapsule() {
  const [state, setState] = useState(readDomAppearance)

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return
    const root = document.documentElement
    const observer = new MutationObserver(() => {
      setState(readDomAppearance())
    })
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-dark", "data-theme", "data-accent"],
    })
    return () => observer.disconnect()
  }, [])

  const selectAccent = (accent: AccentId) => {
    applyThemeDom({ accent, dark: state.dark })
    writeAppearancePatch({ accent })
    setState((prev) => ({ ...prev, accent }))
  }

  const toggleTheme = () => {
    const theme: ThemeId = state.theme === "stone" ? "zinc" : "stone"
    applyThemeDom({ theme, dark: state.dark })
    writeAppearancePatch({ theme })
    setState((prev) => ({ ...prev, theme }))
  }

  const toggleDark = () => {
    const dark = !state.dark
    applyThemeDom({ dark })
    writeAppearancePatch({ color_mode: dark ? "dark" : "light" })
    setState((prev) => ({ ...prev, dark }))
  }

  return (
    <div
      role="group"
      aria-label="外观切换"
      className="inline-flex items-center gap-1 rounded-full border border-[var(--edge)] bg-[var(--card)]/90 p-1 shadow-[var(--shadow-card)] backdrop-blur-xl"
    >
      <div className="flex items-center gap-0.5 pl-1">
        {ACCENTS.map((item) => {
          const active = state.accent === item.id
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-pressed={active}
              onClick={() => selectAccent(item.id)}
              className={cn(
                "grid size-6 cursor-pointer place-items-center rounded-full transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                active ? "ring-1.5 ring-[var(--edge-strong)] bg-[var(--slot)]" : "hover:bg-[var(--slot)]/70",
              )}
            >
              <span aria-hidden="true" className={cn("size-2.5 rounded-full", item.dotClass)} />
            </button>
          )
        })}
      </div>
      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--edge)]" />
      <button
        type="button"
        aria-label={state.theme === "stone" ? "切换冷灰" : "切换暖灰"}
        onClick={toggleTheme}
        className="h-7 cursor-pointer rounded-full px-2.5 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors outline-none hover:bg-[var(--slot)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {state.theme === "stone" ? "暖灰" : "冷灰"}
      </button>
      <Tip label={state.dark ? "切换浅色" : "切换深色"}>
        <Button
          variant="icon"
          size="icon-sm"
          className="size-7 max-md:size-8"
          aria-label={state.dark ? "切换浅色" : "切换深色"}
          onClick={toggleDark}
        >
          {state.dark ? <Sun aria-hidden size={15} /> : <Moon aria-hidden size={15} />}
        </Button>
      </Tip>
    </div>
  )
}

export function AuthTray({
  children,
  statusLabel,
  statusTone = "ready",
  enterHint,
}: {
  children: ReactNode
  statusLabel: string
  statusTone?: "ready" | "offline" | "locked"
  enterHint?: string
}) {
  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse") return
    const rect = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty("--gx", `${Math.round(e.clientX - rect.left)}px`)
    e.currentTarget.style.setProperty("--gy", `${Math.round(e.clientY - rect.top)}px`)
    e.currentTarget.style.setProperty("--sheen", "1")
  }

  const handlePointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.setProperty("--sheen", "0")
  }

  const dotCls = cn(
    "size-1.5 rounded-full shrink-0",
    statusTone === "ready" && "bg-[var(--accent)]",
    statusTone === "offline" && "bg-[var(--warn)]",
    statusTone === "locked" && "bg-[var(--ink-secondary)]",
  )

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-between bg-[var(--bg)] px-5 py-4">
      <div aria-hidden="true" className="auth-stage-grid" />
      <div className="relative z-10 flex w-full max-w-[1120px] items-center justify-end">
        <AppearanceCapsule />
      </div>
      <div className="relative z-10 my-auto flex w-full flex-col items-center py-4">
        <div
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          className="auth-tray w-full max-w-[416px] rounded-[28px] border border-[var(--edge)] bg-[var(--slot)]/90 p-1.5 shadow-[var(--shadow-card)] sky-squircle"
        >
          <div className="relative rounded-[22px] border border-[var(--edge)] bg-[var(--card)] px-7 py-7 shadow-[var(--shadow-card)] max-sm:px-5 max-sm:py-6 sky-squircle">
            {children}
          </div>
          <div className="flex items-center justify-between gap-2 px-3.5 pt-2 pb-1 text-[11.5px] font-medium text-[var(--muted)]">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden="true" className={dotCls} />
              <span className="truncate">{statusLabel}</span>
            </span>
            {enterHint && (
              <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1 max-sm:hidden">
                <span>回车{enterHint}</span>
                <kbd className="auth-kbd">↵</kbd>
              </span>
            )}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="h-7 max-sm:h-2" />
    </main>
  )
}
