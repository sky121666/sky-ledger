import { useEffect, useState, type ReactNode } from "react"
import { Moon, RefreshCw, Sun } from "lucide-react"
import { Badge, Button, Tip } from "@/components/ui"
import { client } from "@/core"
import { readBrandTitle, writeColorMode } from "./api"
import { AuthCardForm } from "./AuthCard"
import { ConnectionForm, LockCard } from "./LockCard"

function LedgerMark() {
  return (
    <div className="mx-auto grid size-12 place-items-center rounded-[14px] btn-keycap">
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
        <circle cx="15.25" cy="7.75" r="1.3" fill="var(--accent)" />
      </svg>
    </div>
  )
}

function AuthTray({ children }: { children: ReactNode }) {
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
    const root = document.documentElement
    root.dataset.dark = String(nextDark)
    root.style.colorScheme = nextDark ? "dark" : "light"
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
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </Button>
        </Tip>
      </div>
      <div className="w-full max-w-[404px] rounded-[26px] border border-[var(--edge)] bg-[var(--slot)]/80 p-1.5 shadow-[var(--shadow-card)] sky-squircle">
        <div className="rounded-[20px] border border-[var(--edge)] bg-[var(--card)] px-7 py-7 max-sm:px-5 max-sm:py-6 sky-squircle">
          {children}
        </div>
      </div>
    </main>
  )
}

export function Connection() {
  return <ConnectionForm />
}

export function LockScreen({
  onUnlock,
  onFallback,
}: {
  onUnlock: () => Promise<unknown>
  onFallback: () => void
}) {
  const [brandTitle] = useState(() => readBrandTitle())

  return (
    <AuthTray>
      <LockCard title={brandTitle} onUnlock={onUnlock} onFallback={onFallback} />
    </AuthTray>
  )
}

export function Identity({ initialized }: { initialized?: boolean }) {
  const [brandTitle] = useState(() => readBrandTitle())
  const [retrying, setRetrying] = useState(false)

  const handleReconnect = () => {
    if (retrying) return
    setRetrying(true)
    void client.invalidateQueries().finally(() => setRetrying(false))
  }

  return (
    <AuthTray>
      <div className="mb-6 flex flex-col items-center text-center">
        <LedgerMark />
        <h1 className="mt-3.5 text-[19px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
          {brandTitle}
        </h1>
        {initialized === false && (
          <Badge tone="accent" className="mt-2">
            首次创建账本
          </Badge>
        )}
        {initialized === undefined && (
          <Badge tone="warn" className="mt-2">
            服务未就绪
          </Badge>
        )}
      </div>
      {initialized !== undefined ? (
        <AuthCardForm key={String(initialized)} initialized={initialized} />
      ) : (
        <Button
          variant="primary"
          size="lg"
          loading={retrying}
          className="w-full"
          onClick={handleReconnect}
        >
          <span>重新连接</span>
          <RefreshCw aria-hidden size={15} />
        </Button>
      )}
      <Connection />
    </AuthTray>
  )
}
