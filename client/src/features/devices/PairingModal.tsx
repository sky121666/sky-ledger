import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { encode } from "uqr"
import { Check, CircleAlert, Copy, RefreshCw } from "lucide-react"
import { Button, ResponsiveModal } from "@/components/ui"
import { notify } from "@/core"
import { buildPairingUrl, createPairingCode, pairingServerOrigin, type PairingCode } from "./api"

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const mm = String(Math.floor(totalSec / 60)).padStart(2, "0")
  const ss = String(totalSec % 60).padStart(2, "0")
  return `${mm}:${ss}`
}

function QrSvg({ value }: { value: string }) {
  const { size, pathData } = useMemo(() => {
    const { data } = encode(value, { ecc: "M", border: 2 })
    const segments: string[] = []
    for (let y = 0; y < data.length; y++) {
      const row = data[y]
      for (let x = 0; x < row.length; x++) {
        if (row[x]) segments.push(`M${x},${y}h1v1h-1z`)
      }
    }
    return { size: data.length, pathData: segments.join("") }
  }, [value])

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="设备配对二维码"
      shapeRendering="crispEdges"
      className="block size-52 max-w-full rounded-xl bg-white p-2 shadow-sm ring-1 ring-black/8"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={pathData} fill="#111111" />
    </svg>
  )
}

export function PairingModal({ onClose }: { onClose: () => void }) {
  const [pairing, setPairing] = useState<PairingCode | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const mountedRef = useRef(true)
  const reqIdRef = useRef(0)

  const origin = useMemo(() => pairingServerOrigin(), [])
  const pairingUrl = useMemo(
    () => (pairing ? buildPairingUrl(origin, pairing.code) : ""),
    [origin, pairing],
  )

  const remainingMs = pairing ? Date.parse(pairing.expires_at) - nowMs : 0
  const expired = Boolean(pairing) && remainingMs <= 0

  const fetchCode = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoading(true)
    setError("")
    setCopied(false)
    try {
      const next = await createPairingCode()
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setPairing(next)
      setNowMs(Date.now())
    } catch (err) {
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setPairing(null)
      setError(err instanceof Error ? err.message : "生成配对码失败")
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void fetchCode()
    return () => {
      mountedRef.current = false
    }
  }, [fetchCode])

  useEffect(() => {
    if (!pairing || expired) return
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [pairing, expired])

  async function copyLink() {
    if (!pairingUrl || expired) return
    try {
      await navigator.clipboard.writeText(pairingUrl)
      setCopied(true)
      notify("已复制配对链接")
    } catch {
      notify("复制失败，请手动复制链接")
    }
  }

  return (
    <ResponsiveModal
      title="配对新设备"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="soft" disabled={loading} loading={loading} onClick={() => void fetchCode()}>
            <RefreshCw size={15} strokeWidth={1.75} aria-hidden />
            <span>刷新配对码</span>
          </Button>
          <Button variant="primary" disabled={!pairingUrl || expired || loading} onClick={() => void copyLink()}>
            {copied ? <Check size={15} strokeWidth={1.75} aria-hidden /> : <Copy size={15} strokeWidth={1.75} aria-hidden />}
            <span>{copied ? "已复制链接" : "复制配对链接"}</span>
          </Button>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
          在新设备的登录页扫描二维码或粘贴配对链接即可一键登录。
        </p>

        {loading ? (
          <div role="status" className="grid size-52 place-items-center rounded-xl border border-[var(--edge)] bg-[var(--slot)] text-sm text-[var(--muted)]">
            正在生成配对码…
          </div>
        ) : error ? (
          <div role="alert" className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--danger-soft)] px-4 py-6 text-sm text-[var(--danger)]">
            <CircleAlert size={16} strokeWidth={1.75} aria-hidden />
            <span>{error}</span>
          </div>
        ) : pairing && !expired ? (
          <QrSvg value={pairingUrl} />
        ) : (
          <div role="status" className="grid size-52 place-items-center rounded-xl border border-dashed border-[var(--edge-strong)] bg-[var(--slot)] px-4 text-sm text-[var(--muted)]">
            配对码已过期，请点击刷新生成新的二维码
          </div>
        )}

        {pairing && !error && (
          <div className="flex items-center gap-2 text-[13px]">
            <span className="text-[var(--muted)]">{expired ? "状态" : "剩余有效时间"}</span>
            <span className={`font-semibold tabular-nums ${expired ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>
              {expired ? "已过期" : formatCountdown(remainingMs)}
            </span>
          </div>
        )}

        <div className="w-full rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-3 py-2 text-left text-[12px] text-[var(--muted)] [overflow-wrap:anywhere]">
          <div>服务器：{origin}</div>
          <div className="mt-1">3 分钟内单次有效，请勿分享给他人。</div>
        </div>
      </div>
    </ResponsiveModal>
  )
}
