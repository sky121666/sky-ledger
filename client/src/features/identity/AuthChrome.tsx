import { useEffect, useRef, useState, type ReactNode } from "react"
import { Moon, Sun } from "lucide-react"
import { BayerDitherBackdrop } from "@/components/bento"
import { Button, Tip } from "@/components/ui"
import { cn } from "@/lib/utils"
import { applyThemeDom } from "@/lib/bootCache"
import { mobile, native } from "@/platform/bookSession"
import { writeColorMode } from "./api"
import { AuthShowcase } from "./AuthShowcase"

export function AuthTray({
  children,
  split = true,
  brandTitle = "sky账本",
}: {
  children: ReactNode
  split?: boolean
  brandTitle?: string
}) {
  const overlay = native && !mobile && typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh")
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

  const manualRef = useRef(false)
  useEffect(() => {
    if (typeof matchMedia !== "function") return
    const media = matchMedia("(prefers-color-scheme: dark)")
    const followSystem = (e: MediaQueryListEvent) => {
      if (manualRef.current) return
      applyThemeDom({ dark: e.matches, mode: "system" })
      setDark(e.matches)
    }
    media.addEventListener?.("change", followSystem)
    return () => media.removeEventListener?.("change", followSystem)
  }, [])

  const toggleDark = () => {
    manualRef.current = true
    const nextDark = !dark
    applyThemeDom({ dark: nextDark, mode: nextDark ? "dark" : "light" })
    writeColorMode(nextDark)
    setDark(nextDark)
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-x-clip bg-[var(--bg)] px-5 pt-[calc(var(--safe-top)+40px)] pb-[calc(var(--safe-bottom)+40px)]">
      <BayerDitherBackdrop variant="auth" className="fixed inset-0 z-0 h-full w-full" />
      {overlay && <div aria-hidden data-slot="macos-drag-strip" className="fixed inset-x-0 top-0 z-[5] h-9 [-webkit-app-region:drag] [--app-region:drag]" />}
      <div className="fixed top-[calc(var(--safe-top)+16px)] right-5 z-10 [-webkit-app-region:no-drag] [--app-region:no-drag]">
        <Tip label={dark ? "切换浅色" : "切换深色"}>
          <Button
            variant="icon"
            size="icon"
            aria-label={dark ? "切换浅色" : "切换深色"}
            onClick={toggleDark}
            className="border border-[var(--edge)] bg-[var(--card)]/90 shadow-[var(--shadow-key)] max-md:size-10"
          >
            {dark ? <Sun aria-hidden size={17} /> : <Moon aria-hidden size={17} />}
          </Button>
        </Tip>
      </div>

      {split ? (
        <div className="relative z-[1] grid w-full max-w-[960px] items-center gap-10 lg:grid-cols-12">
          <AuthShowcase title={brandTitle} />
          <div className="bento-card-anim mx-auto w-full max-w-[408px] rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-8 shadow-[var(--shadow-pop)] max-sm:p-6 lg:col-span-5 lg:max-w-none sky-squircle">
            {children}
          </div>
        </div>
      ) : (
        <div
          className={cn(
            "bento-card-anim relative z-[1] w-full max-w-[400px] rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-8 shadow-[var(--shadow-pop)] max-sm:p-6 sky-squircle",
          )}
        >
          {children}
        </div>
      )}
    </main>
  )
}
