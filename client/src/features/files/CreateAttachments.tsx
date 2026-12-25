import { useEffect, useRef, useState, type ChangeEvent } from "react"
import { Camera, FileText, Paperclip, X } from "lucide-react"
import { Button } from "@/components/ui"
import { accepted, formatSize, MAX_FILES_PER_TX, validatePendingFile } from "./api"

export type CreateAttachmentProps = {
  mode: "create"
  files: File[]
  onFilesChange: (files: File[]) => void
  disabled?: boolean
}

export function CreateAttachments({ files, onFilesChange, disabled }: CreateAttachmentProps) {
  const camera = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [error, setError] = useState("")
  const [urls, setUrls] = useState<string[]>([])

  useEffect(() => {
    const next = files.map((file) => file.type.startsWith("image/") ? URL.createObjectURL(file) : "")
    setUrls(next)
    return () => next.forEach((url) => { if (url) URL.revokeObjectURL(url) })
  }, [files])

  function handlePick(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ""
    if (!picked.length) return
    const next = [...files]
    let message = ""
    for (const file of picked) {
      const issue = validatePendingFile(file, next.length)
      if (issue) message ||= issue
      else next.push(file)
    }
    setError(message)
    if (next.length !== files.length) onFilesChange(next)
  }

  const blocked = Boolean(disabled) || files.length >= MAX_FILES_PER_TX
  return (
    <div className="grid min-w-0 gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)]/70 p-2.5 text-[12.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-[var(--ink-secondary)]">附件 · {files.length}/{MAX_FILES_PER_TX}</span>
        <div className="flex gap-1.5">
          <input hidden ref={camera} aria-label="拍摄票据" type="file" capture="environment" accept="image/*" disabled={blocked} onChange={handlePick} />
          <input hidden ref={picker} aria-label="上传附件" type="file" accept={accepted} multiple disabled={blocked} onChange={handlePick} />
          <Button type="button" size="sm" variant="soft" disabled={blocked} onClick={() => camera.current?.click()}>
            <Camera size={14} />拍照
          </Button>
          <Button type="button" size="sm" variant="soft" disabled={blocked} onClick={() => picker.current?.click()}>
            <Paperclip size={14} />上传附件
          </Button>
        </div>
      </div>
      {files.length > 0 && (
        <div className="grid gap-1.5">
          {files.map((file, i) => (
            <div key={`${file.name}-${file.size}-${i}`} className="flex min-w-0 items-center gap-2 rounded-[var(--radius-chip)] bg-[var(--card)]/70 px-2 py-1.5">
              {urls[i] ? (
                <img src={urls[i]} alt={file.name} className="size-8 shrink-0 rounded object-cover" />
              ) : (
                <FileText size={18} className="shrink-0 text-[var(--muted)]" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium">{file.name}</div>
                <div className="text-[11px] tabular-nums text-[var(--muted)]">{formatSize(file.size)}</div>
              </div>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`移除 ${file.name}`} disabled={disabled}
                onClick={() => onFilesChange(files.filter((_, index) => index !== i))}>
                <X size={14} />
              </Button>
            </div>
          ))}
          <span className="text-[11px] text-[var(--muted)]">保存交易后自动上传原件</span>
        </div>
      )}
      {error && <div role="alert" className="text-[12px] text-[var(--danger)]">{error}</div>}
    </div>
  )
}
