import { useEffect, useState, type ReactNode } from "react"
import { Moon, Sun } from "lucide-react"
import { Button, Tip } from "@/components/ui"
import { applyThemeDom } from "@/lib/bootCache"
import { writeColorMode } from "./api"

export function LedgerMark() {
  return (
    <div className="mx-auto grid size-12 place-items-center rounded-[14px] border border-[var(--edge)] bg-[var(--slot)] shadow-[var(--shadow-key)] sky-squircle">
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
  )
}

export function AuthTray({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.dataset.dark === "true",
  )

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return
    const root = document.documentElement
    const observer = new MutationObserver(() => {
      setDark(root.dataset.dark === "true")
    })
    observer.observe(root, { attributes: true, attributeFilter: ["data-dark"] })
    return () => observer.disconnect()
  }, [])

  const toggleDark = () => {
    const nextDark = !dark
    applyThemeDom({ dark: nextDark })
    writeColorMode(nextDark)
    setDark(nextDark)
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center bg-[var(--bg)] px-5 py-10">
      <div className="fixed top-4 right-5 z-10">
        <Tip label={dark ? "切换浅色" : "切换深色"}>
          <Button
            variant="icon"
            size="icon"
            aria-label={dark ? "切换浅色" : "切换深色"}
            onClick={toggleDark}
          >
            {dark ? <Sun aria-hidden size={17} /> : <Moon aria-hidden size={17} />}
          </Button>
        </Tip>
      </div>
      <div className="w-full max-w-[404px] rounded-[26px] border border-[var(--edge)] bg-[var(--slot)]/85 p-1.5 shadow-[var(--shadow-card)] sky-squircle">
        <div className="rounded-[20px] border border-[var(--edge)] bg-[var(--card)] px-7 py-7 shadow-[var(--shadow-card)] max-sm:px-5 max-sm:py-6 sky-squircle">
          {children}
        </div>
      </div>
    </main>
  )
}
