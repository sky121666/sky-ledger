import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { Download, Eye, FileImage, FileText, Paperclip, RotateCw, Trash2, ZoomIn, ZoomOut } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { txTypeLabels } from "@/core"
import type { Transaction } from "@/types/api"
import { Button, EmptyState, ResponsiveModal } from "@/components/ui"
import { fileError, fileLabel, formatSize, saveFile, type FileInfo } from "./api"

export interface Preview {
  item: FileInfo
  body: Blob
}

export function FilePreview({ item, body, tx, close }: Preview & { tx?: Transaction; close: () => void }) {
  const [src, setSrc] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [scale, setScale] = useState(1)
  const [rotation, setRotation] = useState(0)
  const image = useRef<HTMLImageElement>(null)
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!image.current || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect))
    observer.observe(image.current)
    return () => observer.disconnect()
  }, [src])

  // 将变换后越过滚动区域左上角的部分移回可滚动范围。
  const sideways = rotation % 180 !== 0
  const left = `max(0px, calc(${(sideways ? height : width) * scale / 2}px - 50%))`
  const top = Math.max(0, ((sideways ? width : height) * scale - height) / 2)

  async function save() {
    setBusy(true)
    setError("")
    try {
      await saveFile(body, item)
    } catch (error) {
      setError("导出附件失败，" + fileError(error))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    const url = URL.createObjectURL(body.slice(0, body.size, item.mime_type))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [body, item])
  return (
    <ResponsiveModal title={fileLabel(item)} onClose={close} className="w-[min(94vw,740px)]" footer={
      <Button variant="primary" loading={busy} onClick={save}><Download size={16} />下载原件</Button>
    }>
      <div className={tx ? "grid gap-4 md:grid-cols-[minmax(0,1fr)_216px] md:items-start" : undefined}>
        <div className="min-w-0">
          <div className="overflow-auto rounded-[var(--radius-slot)] bg-[var(--slot)]/60 p-3" data-vaul-no-drag>
            <div className="relative" style={{ left, top }}>
              {src && <img ref={image} alt="票据原图" src={src}
                style={{ transform: `scale(${scale}) rotate(${rotation}deg)` }}
                className="mx-auto max-h-[52dvh] max-w-full object-contain transition-transform duration-150" />}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-1">
            <Button variant="soft" size="icon-sm" aria-label="缩小票据" disabled={scale <= 0.75} onClick={() => setScale(s => s - 0.25)}>
              <ZoomOut size={16} />
            </Button>
            <Button variant="ghost" size="sm" aria-label="重置视图" className="min-w-14 tabular-nums"
              onClick={() => { setScale(1); setRotation(0) }}>
              {Math.round(scale * 100)}%
            </Button>
            <Button variant="soft" size="icon-sm" aria-label="放大票据" disabled={scale >= 2.5} onClick={() => setScale(s => s + 0.25)}>
              <ZoomIn size={16} />
            </Button>
            <Button variant="soft" size="sm" onClick={() => setRotation(r => (r + 90) % 360)}>
              <RotateCw size={15} />旋转
            </Button>
          </div>
        </div>
        {tx && (
          <aside className="min-w-0 rounded-[var(--radius-slot)] bg-[var(--slot)]/60 p-3 text-sm [overflow-wrap:anywhere]">
            <div className="text-xs text-[var(--muted)]">关联流水</div>
            <div className="mt-2 font-medium">{tx.remark || tx.category_name || txTypeLabels[tx.type]}</div>
            <MoneyText value={tx.amount_cents} className="mt-1 block text-base font-bold" />
            <div className="mt-1 text-xs text-[var(--muted)]">{tx.occurred_on} · {tx.account_name}</div>
            <Link to={`/ledger?start=${tx.occurred_on}&end=${tx.occurred_on}`} onClick={close}
              className="mt-3 inline-block font-medium text-[var(--accent)] hover:underline">查看关联明细</Link>
          </aside>
        )}
      </div>
      {error && <div role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</div>}
    </ResponsiveModal>
  )
}

interface Props {
  items: FileInfo[]
  busy: boolean
  open: (item: FileInfo, preview: boolean) => void
  remove: (item: FileInfo) => void
}

export function FileRows({ items, busy, open, remove }: Props) {
  if (!items.length) return <EmptyState size="card" icon={Paperclip} title="还没有附件" />
  return (
    <div className="divide-y divide-[var(--edge)]/60">
      {items.map((item) => {
        const pdf = item.mime_type === "application/pdf"
        const Icon = pdf ? FileText : FileImage
        const name = fileLabel(item)
        return (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Icon size={18} className="shrink-0 text-[var(--muted)]" />
              <div className="min-w-0 text-[13px] font-medium">
                <div className="break-all">{name}</div>
                <div className="text-[11.5px] font-normal text-[var(--muted)]">
                  {formatSize(item.size_bytes)} · {new Date(item.created_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {!pdf && <Button size="sm" variant="soft" disabled={busy} aria-label={`预览 ${name}`} onClick={() => open(item, true)}><Eye size={14} />预览</Button>}
              <Button size="sm" variant="soft" disabled={busy} aria-label={`下载 ${name}`} onClick={() => open(item, false)}><Download size={14} />下载</Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`删除 ${name}`} onClick={() => remove(item)}><Trash2 size={14} />删除</Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
