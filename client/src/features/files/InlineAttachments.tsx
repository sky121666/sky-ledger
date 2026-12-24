import { useEffect, useRef, useState, type ChangeEvent } from "react"
import { Camera, FileText, Paperclip, X } from "lucide-react"
import { Button, useConfirm } from "@/components/ui"
import { client, invalidateDomainQueries, notify } from "@/core"
import type { Transaction } from "@/types/api"
import {
  accepted, changeFile, fileError, fileLabel, filePath, formatSize, invalidFile,
  MAX_FILES_PER_TX, readFile, saveFile, useFileQuery, validatePendingFile, type FileInfo, type FileList,
} from "./api"
import { FilePreview, FileRows, type Preview } from "./FileRows"

type CreateProps = {
  mode: "create"
  files: File[]
  onFilesChange: (files: File[]) => void
  disabled?: boolean
}

type EditProps = {
  mode: "edit"
  transaction: Transaction
  enabled: boolean
  disabled?: boolean
  onTransactionChange: (tx: Transaction) => void
}

export function InlineAttachments(props: CreateProps | EditProps) {
  return props.mode === "create" ? <CreateAttachments {...props} /> : <EditAttachments {...props} />
}

function CreateAttachments({ files, onFilesChange, disabled }: CreateProps) {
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

function EditAttachments({ transaction, enabled, disabled, onTransactionChange }: EditProps) {
  const camera = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { data, isPending, error, key, refetch } = useFileQuery<FileList>(filePath(transaction.id), enabled)
  const confirm = useConfirm()
  const [preview, setPreview] = useState<Preview>()
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function perform(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage("")
    try {
      await action()
    } catch (e) {
      if (mounted.current) {
        setMessage(fileError(e))
        void refetch()
      }
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function upload(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ""
    if (!picked.length || !data) return
    void perform(async () => {
      let current = data
      let count = 0
      for (const file of picked) {
        const issue = invalidFile(current, file)
        if (issue) throw Error(issue)
        current = await changeFile(current, file)
        count++
        if (mounted.current) {
          client.setQueryData(key, current)
          onTransactionChange(current.transaction)
        }
      }
      if (count > 0) {
        if (mounted.current) notify("附件已上传")
        await invalidateDomainQueries("transactions")
      }
    })
  }

  function remove(item: FileInfo) {
    if (!data) return
    void perform(async () => {
      if (!await confirm({
        title: "删除这份附件？",
        description: `${fileLabel(item)} 将被永久删除，不进入交易回收站。请先下载留存。`,
        confirmLabel: "删除附件",
        destructive: true,
      })) return
      if (!mounted.current) return
      const updated = await changeFile(data, item)
      if (mounted.current) {
        client.setQueryData(key, updated)
        onTransactionChange(updated.transaction)
        notify("附件已删除")
      }
      await invalidateDomainQueries("transactions")
    })
  }

  function open(item: FileInfo, view: boolean) {
    void perform(async () => {
      const body = await readFile(transaction.id, item)
      if (!mounted.current) return
      if (view && item.mime_type !== "application/pdf") setPreview({ item, body })
      else await saveFile(body, item)
    })
  }

  const ready = data?.transaction?.id === transaction.id ? data : undefined
  const blocked = Boolean(disabled) || busy || !ready || !!invalidFile(ready)
  const count = ready?.items.length ?? transaction.file_count ?? 0

  return (
    <div className="grid min-w-0 gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)]/70 p-2.5 text-[12.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-[var(--ink-secondary)]">附件 · {count}/{ready?.max_per_transaction ?? MAX_FILES_PER_TX}</span>
        <div className="flex gap-1.5">
          <input hidden ref={camera} aria-label="拍摄票据" type="file" capture="environment" accept="image/*" disabled={blocked} onChange={upload} />
          <input hidden ref={picker} aria-label="上传附件" type="file" accept={accepted} multiple disabled={blocked} onChange={upload} />
          <Button type="button" size="sm" variant="soft" disabled={blocked} onClick={() => camera.current?.click()}>
            <Camera size={14} />拍照
          </Button>
          <Button type="button" size="sm" variant="soft" disabled={blocked} onClick={() => picker.current?.click()}>
            <Paperclip size={14} />上传附件
          </Button>
        </div>
      </div>
      {message && <div role="alert" className="text-[12px] text-[var(--danger)]">{message}</div>}
      {enabled && isPending && <span role="status" className="text-[12px] text-[var(--muted)]">正在读取附件…</span>}
      {enabled && error && (
        <div role="alert" className="flex items-center justify-between gap-2 text-[12px] text-[var(--danger)]">
          <span>{fileError(error)}</span>
          <Button type="button" size="sm" variant="soft" onClick={() => void refetch()}>重试</Button>
        </div>
      )}
      {ready && <FileRows items={ready.items} busy={busy || Boolean(disabled)} open={open} remove={remove} />}
      {preview && ready && <FilePreview {...preview} tx={ready.transaction} close={() => setPreview(undefined)} />}
    </div>
  )
}
