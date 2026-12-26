import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { Check, CircleAlert, Fingerprint, Link2, ShieldCheck } from "lucide-react"
import { Badge, Button, Input } from "@/components/ui"
import { cn } from "@/lib/utils"
import { native } from "@/platform/bridge"
import { getSavedServer, hasLocalCore, normalizeServerUrl, probeServer, readBrandTitle, readLastUsername, saveLocalServer, saveServer } from "./api"

export function ConnectionForm({ className }: { className?: string } = {}) {
  const inputId = useId()
  const [url, setUrl] = useState(() => getSavedServer())
  const [error, setError] = useState("")

  const [busy, setBusy] = useState(false)
  const [canForce, setCanForce] = useState(false)
  const probeRef = useRef<AbortController | null>(null)
  useEffect(() => () => probeRef.current?.abort(), [])
  if (!native) return null
  const localAvailable = hasLocalCore()
  const remote = Boolean(getSavedServer())

  async function switchLocal() {
    if (busy) return
    setBusy(true)
    setCanForce(false)
    setError("")
    try { await saveLocalServer() }
    catch (err) { setError(err instanceof Error ? err.message : "无法切换回本机独立账本") }
    finally { setBusy(false) }
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    probeRef.current?.abort()
    const controller = new AbortController()
    probeRef.current = controller
    setBusy(true)
    setError("")
    setCanForce(false)
    let probing = false
    try {
      const origin = normalizeServerUrl(url)
      probing = true
      const info = await probeServer(origin, controller.signal)
      if (controller.signal.aborted) return
      probing = false
      await saveServer(info.origin)
    } catch (err) {
      if (controller.signal.aborted) return
      setCanForce(probing)
      setError(err instanceof Error ? err.message : "服务器连接失败")
    } finally {
      if (probeRef.current === controller) probeRef.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <form
      className={cn("grid gap-3", className ?? "mt-5 border-t border-[var(--edge)] pt-5")}
      onSubmit={handleSubmit}
    >
      {localAvailable && (
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-medium text-[var(--muted)]">
            数据连接
            {remote ? <Badge tone="neutral">直连自建服务器</Badge> : <Badge tone="accent">本机独立账本 · 离线可用</Badge>}
          </div>
          <p className="m-0 text-[11.5px] text-[var(--muted)]">
            {remote
              ? "当前直连自建服务器；如需完全离线记账并按需同步，可切换回本机独立账本。"
              : "当前使用本机独立账本（离线可用）；也可在下方填写地址直连自建服务器。"}
          </p>
        </div>
      )}
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={inputId} className="text-[12.5px] font-medium text-[var(--muted)]">
          服务器地址
        </label>
        <div className="group relative">
          <Link2
            aria-hidden
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)] transition-colors group-focus-within:text-[var(--ink)]"
          />
          <Input
            id={inputId}
            type="text"
            inputMode="url"
            disabled={busy}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              setCanForce(false)
              if (error) setError("")
            }}
            placeholder="https://ledger.example.com"
            className="h-11 pl-9 text-[14px]"
            required
          />
        </div>
      </div>
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]"
        >
          <CircleAlert aria-hidden size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <Button loading={busy} type="submit" variant="soft" size="lg" className="w-full">
        {busy ? "正在检查连接…" : "连接服务器"}
      </Button>
      {localAvailable && remote && (
        <Button type="button" variant="ghost" disabled={busy} onClick={switchLocal}>
          切换回本机独立账本
        </Button>
      )}
      {canForce && (
        <Button type="button" variant="ghost" onClick={async () => {
          try { await saveServer(normalizeServerUrl(url)) } catch (e) { setError(e instanceof Error ? e.message : "无法保存服务器地址") }
        }}>
          仍强制保存此地址
        </Button>
      )}
    </form>
  )
}

export function LockCard({
  onUnlock,
  onFallback,
  title,
}: {
  onUnlock: () => Promise<unknown>
  onFallback: () => void
  title?: string
}) {
  const [busy, setBusy] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [lastUser] = useState(() => readLastUsername())
  const heading = title ?? readBrandTitle()

  const handleUnlock = async () => {
    if (busy || unlocked) return
    setBusy(true)
    try {
      setUnlocked((await onUnlock()) === true)
    } catch {
      setUnlocked(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-center">
      <div className="mx-auto grid size-14 place-items-center rounded-[18px] border border-[var(--edge)] bg-[var(--slot)] p-1.5 shadow-[var(--shadow-card)] sky-squircle">
        <div className="grid size-full place-items-center rounded-[13px] btn-keycap">
          <ShieldCheck aria-hidden size={22} className="text-[var(--ink)]" />
        </div>
      </div>
      <h1 className="mt-3.5 text-[20px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
        {heading}
      </h1>
      {lastUser && (
        <Badge tone="neutral" className="mt-2">
          {lastUser}
        </Badge>
      )}
      <div className="mt-6 grid w-full gap-2.5">
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          className="w-full"
          onClick={() => void handleUnlock()}
        >
          {unlocked ? (
            <>
              <Check aria-hidden size={16} className="check-pop" />
              <span>已解锁</span>
            </>
          ) : (
            <>
              <Fingerprint aria-hidden size={16} />
              <span>生物识别解锁</span>
            </>
          )}
        </Button>
        <Button
          variant="soft"
          size="lg"
          disabled={busy || unlocked}
          className="w-full"
          onClick={onFallback}
        >
          使用密码登录
        </Button>
      </div>
    </div>
  )
}
