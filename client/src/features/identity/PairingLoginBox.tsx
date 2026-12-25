import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react"
import { CircleAlert, QrCode, ScanLine } from "lucide-react"
import { Button, Input } from "@/components/ui"
import { hasBarcodeScanner, parsePairingLink, scanPairingQr, submitPairingLogin } from "./pairing"

export function PairingLoginBox() {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState("")
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState("")
  const abortRef = useRef<AbortController | null>(null)
  const canScan = useMemo(() => hasBarcodeScanner(), [])

  useEffect(() => () => abortRef.current?.abort(), [])

  const parsedPreview = useMemo(() => {
    if (!link.trim()) return null
    try {
      return parsePairingLink(link)
    } catch {
      return null
    }
  }, [link])

  function toggle() {
    abortRef.current?.abort()
    abortRef.current = null
    setScanning(false)
    setOpen((prev) => !prev)
    setLink("")
    setError("")
  }

  async function handleScan() {
    if (busy || scanning) return
    const controller = new AbortController()
    abortRef.current = controller
    setScanning(true)
    setError("")
    try {
      const value = await scanPairingQr(controller.signal)
      parsePairingLink(value)
      setLink(value)
      setBusy(true)
      await submitPairingLogin(value)
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "扫码配对失败")
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setScanning(false)
      setBusy(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || scanning) return
    setError("")
    try {
      parsePairingLink(link)
    } catch (err) {
      setError(err instanceof Error ? err.message : "请输入有效的配对链接")
      return
    }
    setBusy(true)
    try {
      await submitPairingLogin(link)
    } catch (err) {
      setError(err instanceof Error ? err.message : "配对登录失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 border-t border-[var(--edge)] pt-3">
      <Button
        className="w-full"
        aria-expanded={open}
        variant="ghost"
        disabled={busy}
        onClick={toggle}
      >
        <QrCode size={16} strokeWidth={1.75} aria-hidden />
        {open ? "收起二维码配对" : "使用配对码登录"}
      </Button>
      {open && (
        <form className="mt-2 grid gap-3" onSubmit={(e) => void handleSubmit(e)}>
          <div className="grid gap-1.5">
            <label htmlFor={inputId} className="text-[12.5px] font-medium text-[var(--muted)]">
              配对链接
            </label>
            <Input
              id={inputId}
              type="text"
              autoComplete="off"
              disabled={busy || scanning}
              value={link}
              placeholder="skyledger://pair?server=https://...&code=..."
              onChange={(e) => {
                setLink(e.target.value)
                if (error) setError("")
              }}
            />
          </div>
          {parsedPreview && (
            <p className="m-0 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
              目标服务器：<span className="font-medium text-[var(--ink-secondary)]">{parsedPreview.server}</span>
            </p>
          )}
          <p className="m-0 text-xs leading-relaxed text-[var(--muted)]">
            在已登录设备的「登录设备 → 配对新设备」中生成一次性二维码（3 分钟内单次有效）。
          </p>
          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
              <CircleAlert size={14} strokeWidth={1.75} className="shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}
          <div className="flex gap-2">
            {canScan && (
              <Button
                type="button"
                variant="soft"
                className="flex-1"
                disabled={busy}
                loading={scanning}
                onClick={() => void handleScan()}
              >
                <ScanLine size={15} strokeWidth={1.75} aria-hidden />
                <span>{scanning ? "正在扫码…" : "扫码登录"}</span>
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              className="flex-1"
              loading={busy}
              disabled={!link.trim() || scanning}
            >
              配对登录
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
