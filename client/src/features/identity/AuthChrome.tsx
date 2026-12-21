import { useEffect, useState, type ReactNode } from "react"
import { Moon, Sun } from "lucide-react"
import { BrandIconGlyph } from "@/components/bento"
import { Button, Tip } from "@/components/ui"
import { cn } from "@/lib/utils"
import { applyThemeDom, readBrandIcon } from "@/lib/bootCache"
import { writeColorMode } from "./api"
import { AuthShowcase } from "./AuthShowcase"

export function LedgerMark({ icon }: { icon?: string }) {
  const resolved = icon ?? readBrandIcon()
  const isCustom = resolved.startsWith("data:image/")
  return (
    <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[14px] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-key)] sky-squircle">
      {resolved === "bento" ? (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3.5" width="18" height="17" rx="5.5" stroke="var(--ink)" strokeWidth="1.75" />
          <path d="M9.5 3.5v17M9.5 12H21" stroke="var(--ink)" strokeWidth="1.75" />
          <circle cx="15.25" cy="7.75" r="1.35" fill="var(--accent)" />
        </svg>
      ) : (
        <BrandIconGlyph
          icon={resolved}
          size={isCustom ? 48 : 22}
          framed={false}
          className={isCustom ? "size-full" : "text-[var(--ink)]"}
        />
      )}
    </div>
  )
}

export function AuthTray({
  children,
  split = true,
  brandTitle = "sky账本",
}: {
  children: ReactNode
  split?: boolean
  brandTitle?: string
}) {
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
    <main className="auth-dot-canvas relative flex min-h-dvh flex-col items-center justify-center px-5 pt-[calc(env(safe-area-inset-top)+40px)] pb-[calc(env(safe-area-inset-bottom)+40px)]">
      <div className="fixed top-[calc(env(safe-area-inset-top)+16px)] right-5 z-10">
        <Tip label={dark ? "切换浅色" : "切换深色"}>
          <Button
            variant="icon"
            size="icon"
            aria-label={dark ? "切换浅色" : "切换深色"}
            onClick={toggleDark}
            className="border border-[var(--edge)] bg-[var(--card)]/90 shadow-[var(--shadow-key)]"
          >
            {dark ? <Sun aria-hidden size={17} /> : <Moon aria-hidden size={17} />}
          </Button>
        </Tip>
      </div>

      {split ? (
        <div className="grid w-full max-w-[960px] items-center gap-10 lg:grid-cols-12">
          <AuthShowcase title={brandTitle} />
          <div className="mx-auto w-full max-w-[408px] rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-8 shadow-[var(--shadow-pop)] max-sm:p-6 lg:col-span-5 lg:max-w-none sky-squircle">
            {children}
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "w-full max-w-[400px] rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-8 shadow-[var(--shadow-pop)] max-sm:p-6 sky-squircle",
          )}
        >
          {children}
        </div>
      )}
    </main>
  )
}
