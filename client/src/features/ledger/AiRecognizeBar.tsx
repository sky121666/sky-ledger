import { useEffect, useRef, useState, type ReactNode } from "react"
import { Camera } from "lucide-react"
import { AiProviderSettingsDialog } from "./AiProviderSettingsDialog"
import { AiReceiptPreview } from "./AiReceiptPreview"
import { compressReceiptImage, extractClipboardImage, type CompressedReceipt } from "@/lib/receiptImage"
import { Button, Input } from "@/components/ui"
import { notify, useApp } from "@/core"
import { enqueueAiReceipts, enqueueAiText } from "@/features/aiInbox"
import { isBookMember } from "@/platform/bookSession"
import { cn } from "@/lib/utils"
import type { Account, QuickEntryDraft } from "@/types/api"
import { AiStagePreview } from "./AiStagePreview"
import { recognizeQuickEntry, type QuickEntryRecognizeResult } from "./api"
import { usePendingSharePrefill } from "./usePendingSharePrefill"

export function AiRecognizeBar({
  initialText = "",
  open, onOpenChange, children,
  accounts, defaultAccountId, onBatchSaved,
  onApply,
}: {
  initialText?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children?: ReactNode
  accounts?: Account[]
  defaultAccountId?: number
  onBatchSaved?: () => void
  onApply: (draft: QuickEntryDraft) => void
}) {
  const { user } = useApp()
  const original = useRef<File | undefined>(undefined)
  const [text, setText] = useState(initialText)
  const [file, setFile] = useState<CompressedReceipt | null>(null)
  const [busy, setBusy] = useState(false)
  const [settings, setSettings] = useState(false)
  const [confirmSend, setConfirmSend] = useState(false)
  const [result, setResult] = useState<QuickEntryRecognizeResult | null>(null)
  const [dragging, setDragging] = useState(false)
  const [compressing, setCompressing] = useState(false)
  const locked = busy || compressing
  const fileRef = useRef<HTMLInputElement>(null)
  const autoRan = useRef("")
  const markEdited = usePendingSharePrefill(open, initialText, text, setText)

  const runRecognize = async (queryText: string, queryFile: CompressedReceipt | null) => {
    if (locked) return
    if (!queryText.trim() && !queryFile) {
      notify("请输入一句话或选择小票图片")
      return
    }
    setBusy(true)
    setConfirmSend(false)
    setResult(null)
    try {
      const parsed = await recognizeQuickEntry(queryText, queryFile)
      const next = parsed.draft || parsed.message ? parsed : { ...parsed, message: "未识别到金额，请补充文字或换一张清晰图片" }
      setResult(next)
      if (next.draft && (!next.drafts || next.drafts.length <= 1)) onApply(next.draft)
    } catch {
      notify("未能识别，已保留手填内容")
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const trimmed = initialText.trim()
    if (!open || !trimmed || autoRan.current === trimmed) return
    autoRan.current = trimmed
    void runRecognize(trimmed, null)
  }, [open, initialText])

  const selectImage = async (image?: File) => {
    if (!image || locked) return
    onOpenChange(true)
    setCompressing(true)
    try {
      setFile(await compressReceiptImage(image))
      original.current = image
      setResult(null)
    } catch (error) {
      notify(error instanceof Error ? error.message : "图片处理失败，请重新选择")
    } finally {
      setCompressing(false)
    }
  }

  function background(files?: FileList) {
    if (locked || isBookMember()) return
    if (files?.length) onOpenChange(true)
    const images = files ?? (file && original.current ? [original.current] : undefined)
    if (images ? enqueueAiReceipts(user, images, text) : enqueueAiText(user, text)) {
      original.current = undefined
      setFile(null)
      setResult(null)
      setText("")
      setConfirmSend(false)
    }
  }

  const handleRecognize = () => runRecognize(text, file)

  return (
    <div
      onPaste={(e) => {
        const image = extractClipboardImage(e)
        if (image) {
          e.preventDefault()
          void selectImage(image)
        }
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return
        e.preventDefault()
        setDragging(!locked)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer.files.length > 1 && !isBookMember()) background(e.dataTransfer.files)
        else void selectImage(e.dataTransfer.files[0])
      }}
      className="min-w-0"
    >
      {children}
      {settings && <AiProviderSettingsDialog onReturn={() => {
        setSettings(false)
        setConfirmSend(true)
        setResult((previous) => previous?.draft ? { ...previous, message: undefined } : null)
      }} />}

      <div aria-hidden={!open} inert={!open} data-open={open} className={cn(
        "collapse-grid motion-reduce:transition-none",
        open && "mt-2.5 overflow-hidden rounded-[var(--radius-slot)] bg-[var(--slot)]",
        open && dragging && "bg-[var(--accent-soft)]",
      )}>
        <div className="collapse-grid-inner">
          <div className="p-2.5">
            <div className="flex items-center gap-1.5 rounded-[var(--radius-slot)] bg-[var(--card)]/70 px-1.5 py-1">
              <Input
                value={text}
                readOnly={busy}
                onChange={(e) => { markEdited(); setText(e.target.value); setResult(null) }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    if (!confirmSend) void handleRecognize()
                  }
                }}
                placeholder="例如：昨天午饭 28 元"
                className="h-8 border-0 bg-transparent px-1.5 text-[13px] shadow-none focus:bg-transparent focus:ring-0"
              />
              <input
                ref={fileRef}
                type="file" multiple={!isBookMember()}
                accept="image/jpeg,image/png,image/webp,image/gif"
                aria-label="上传小票"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files
                  if (files && files.length > 1) background(files)
                  else void selectImage(files?.[0])
                  e.target.value = ""
                }}
              />
              <Button
                variant="icon"
                size="icon-sm"
                aria-label="上传小票图片"
                disabled={locked}
                onClick={() => fileRef.current?.click()}
                className={file ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]" : undefined}
              >
                <Camera size={14} />
              </Button>
              {!isBookMember() && (file || text.trim()) && (
                <Button variant="soft" size="sm" disabled={locked} className="shrink-0 px-2" onClick={() => background()}>后台识别</Button>
              )}
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                disabled={locked || (!file && !text.trim())}
                onClick={() => void handleRecognize()}
                className="h-8 rounded-[var(--radius-chip)] px-3 text-[12px]"
              >
                {confirmSend ? "确认识别" : "识别"}
              </Button>
            </div>

            <AiStagePreview compressing={compressing} busy={busy} ready={!!result?.draft} image={!!file} />
            {confirmSend && (
              <p role="status" className="mt-2 px-1 text-xs text-[var(--muted)]">草稿已保留。确认后将发送{file ? "小票图片和文字" : "文字"}给默认服务商。</p>
            )}
            {!confirmSend && !file && !locked && !result && (
              <p className="mt-2 px-1 text-xs text-[var(--muted)]">粘贴或拖入截图，也可点击相机拍照选图</p>
            )}
            <AiReceiptPreview
              receipt={file}
              result={result}
              accounts={accounts}
              defaultAccountId={defaultAccountId}
              disabled={locked}
              onSettings={() => setSettings(true)}
              onRemove={() => { original.current = undefined; setFile(null); setResult(null) }}
              onClearResult={() => setResult(null)}
              onBatchSaved={onBatchSaved}
              onApply={(draft) => { onApply(draft); setResult(null) }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
