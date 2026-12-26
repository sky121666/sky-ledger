import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react"
import { CircleAlert, QrCode, ScanLine } from "lucide-react"
import { Button, Input } from "@/components/ui"
import { onPairingUrl } from "@/platform/bridge"
import { hasBarcodeScanner, parsePairingLink, submitPairingLogin } from "./pairing"
import { QrScannerModal } from "./QrScannerModal"

export function PairingLoginBox({ defaultOpen = false, primary = false }: { defaultOpen?: boolean; primary?: boolean } = {}) {
  const inputId = useId()
  const [open, setOpen] = useState(defaultOpen)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [link, setLink] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const canScan = useMemo(() => hasBarcodeScanner(), [])

  const parsedPreview = useMemo(() => {
    if (!link.trim()) return null
    try {
      return parsePairingLink(link)
    } catch {
      return null
    }
  }, [link])

  const pairWithLink = useCallback(async (raw: string) => {
    setOpen(true)
    setLink(raw)
    setError("")
    try {
      parsePairingLink(raw)
    } catch (err) {
      setError(err instanceof Error ? err.message : "请输入有效的配对链接")
      return
    }
    setBusy(true)
    try {
      await submitPairingLogin(raw)
    } catch (err) {
      setError(err instanceof Error ? err.message : "配对登录失败")
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => onPairingUrl((url) => {
    void pairWithLink(url)
    return true
  }), [pairWithLink])

  function toggle() {
    setScannerOpen(false)
    setOpen((prev) => !prev)
    setLink("")
    setError("")
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || scannerOpen) return
    void pairWithLink(link)
  }

  return (
    <div className={primary ? "grid gap-2" : "mt-4 border-t border-[var(--edge)] pt-3"}>
      <Button
        className="w-full"
        aria-expanded={open}
        variant={primary ? "primary" : "ghost"}
        size={primary ? "lg" : undefined}
        disabled={busy}
        onClick={toggle}
      >
        <QrCode size={16} strokeWidth={1.75} aria-hidden />
        {open ? "收起二维码配对" : (primary ? "扫码配对登录" : "使用配对码登录")}
      </Button>
      {open && (
        <form className="mt-2 grid gap-3" onSubmit={handleSubmit}>
          <div className="grid gap-1.5">
            <label htmlFor={inputId} className="text-[12.5px] font-medium text-[var(--muted)]">
              配对链接
            </label>
            <Input
              id={inputId}
              type="text"
              autoComplete="off"
              disabled={busy || scannerOpen}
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
            在已登录设备的「登录设备 → 配对新设备」中生成一次性二维码，也可直接用手机系统相机扫码唤起登录。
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
                onClick={() => {
                  setError("")
                  setScannerOpen(true)
                }}
              >
                <ScanLine size={15} strokeWidth={1.75} aria-hidden />
                <span>扫码登录</span>
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              className="flex-1"
              loading={busy}
              disabled={!link.trim() || scannerOpen}
            >
              配对登录
            </Button>
          </div>
        </form>
      )}
      {scannerOpen && (
        <QrScannerModal
          onClose={() => setScannerOpen(false)}
          onDetected={(value) => {
            setScannerOpen(false)
            void pairWithLink(value)
          }}
        />
      )}
    </div>
  )
}
