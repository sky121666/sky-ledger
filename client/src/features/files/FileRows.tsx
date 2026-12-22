import { useEffect, useState } from "react"
import { Download, Eye, FileImage, FileText, Paperclip, Trash2 } from "lucide-react"
import { Button, EmptyState, ResponsiveModal } from "@/components/ui"
import { fileError, fileLabel, formatSize, saveFile, type FileInfo } from "./api"

export interface Preview {
  item: FileInfo
  body: Blob
}

export function FilePreview({ item, body, close }: Preview & { close: () => void }) {
  const [src, setSrc] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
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
    <ResponsiveModal title={fileLabel(item)} onClose={close} footer={
      <Button variant="primary" loading={busy} onClick={save}><Download size={16} />下载原件</Button>
    }>
      {src && <img alt="票据原图" src={src} className="mx-auto max-h-[65dvh] max-w-full object-contain" />}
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
  if (!items.length) return <EmptyState size="card" icon={Paperclip} title="这笔交易还没有附件" />
  return (
    <div>
      {items.map((item) => {
        const pdf = item.mime_type === "application/pdf"
        const Icon = pdf ? FileText : FileImage
        const name = fileLabel(item)
        return (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-2.5 last:border-0">
            <div className="flex min-w-0 items-center gap-2">
              <Icon size={20} className="shrink-0 text-[var(--muted)]" />
              <div className="min-w-0 text-[14px] font-medium">
                <div className="break-all">{name}</div>
                <div className="text-[12px] font-normal text-[var(--muted)]">
                  {formatSize(item.size_bytes)} · {new Date(item.created_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {!pdf && <Button variant="soft" disabled={busy} aria-label={`预览 ${name}`} onClick={() => open(item, true)}><Eye size={15} />预览</Button>}
              <Button variant="soft" disabled={busy} aria-label={`下载 ${name}`} onClick={() => open(item, false)}><Download size={15} />下载</Button>
              <Button variant="ghost" disabled={busy} aria-label={`删除 ${name}`} onClick={() => remove(item)}><Trash2 size={15} />删除</Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
