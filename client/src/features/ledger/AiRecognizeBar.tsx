import { useRef, useState } from "react"
import { Camera, ChevronDown, Sparkles } from "lucide-react"
import { AiProviderSettingsDialog } from "./AiProviderSettingsDialog"
import { AiReceiptPreview } from "./AiReceiptPreview"
import { compressReceiptImage, extractClipboardImage, type CompressedReceipt } from "@/lib/receiptImage"
import { Button, Input } from "@/components/ui"
import { notify } from "@/core"
import { cn } from "@/lib/utils"
import type { QuickEntryDraft } from "@/types/api"
import { AiHalo } from "./AiHalo"
import { recognizeQuickEntry, type QuickEntryRecognizeResult } from "./api"

export function AiRecognizeBar({
  initialText = "",
  initialExpanded = false,
  onApply,
}: {
  initialText?: string
  initialExpanded?: boolean
  onApply: (draft: QuickEntryDraft) => void
}) {
  const [expanded, setExpanded] = useState(initialExpanded || Boolean(initialText))
  const [haloSeq, setHaloSeq] = useState(() => (expanded ? 1 : 0))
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

  const selectImage = async (image?: File) => {
    if (!image || locked) return
    setExpanded(true)
    setCompressing(true)
    try {
      setFile(await compressReceiptImage(image))
      setResult(null)
    } catch (error) {
      notify(error instanceof Error ? error.message : "图片处理失败，请重新选择")
    } finally {
      setCompressing(false)
    }
  }

  const toggleExpanded = () => {
    if (!expanded) setHaloSeq((seq) => seq + 1)
    setExpanded(!expanded)
  }

  const handleRecognize = async () => {
    if (locked) return
    if (!text.trim() && !file) {
      notify("请输入一句话或选择小票图片")
      return
    }
    setHaloSeq((seq) => seq + 1)
    setBusy(true)
    setConfirmSend(false)
    setResult(null)
    try {
      const parsed = await recognizeQuickEntry(text, file)
      setResult(parsed.draft || parsed.message ? parsed : { ...parsed, message: "未识别到金额，请补充文字或换一张清晰图片" })
    } catch {
      notify("未能识别，已保留手填内容")
    } finally {
      setBusy(false)
    }
  }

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
        void selectImage(e.dataTransfer.files[0])
      }}
      className={cn(
        "relative min-w-0 overflow-hidden rounded-2xl border transition-colors duration-200",
        (initialExpanded || initialText) && "order-first",
        expanded
          ? "border-[var(--edge)] bg-[var(--slot)]/75"
          : "border-transparent bg-[var(--slot)] hover:bg-[var(--slot-hover)]",
        dragging && "border-dashed border-[var(--accent)] bg-[var(--accent-soft)]",
      )}
    >
      <AiHalo trigger={haloSeq} />
      {settings && <AiProviderSettingsDialog onReturn={() => {
        setSettings(false)
        setConfirmSend(true)
        setResult((previous) => previous?.draft ? { ...previous, message: undefined } : null)
      }} />}

      <button
        type="button"
        aria-expanded={expanded}
        onClick={toggleExpanded}
        className="flex h-9 w-full cursor-pointer items-center justify-between px-3.5 text-[12.5px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
      >
        <span className="inline-flex items-center gap-1.5">
          <Sparkles size={14} className="text-[var(--accent)]" />
          <span>AI 一句话 / 小票识别</span>
        </span>
        <ChevronDown
          size={14}
          className={cn(
            "transition-transform duration-[260ms] ease-[var(--ease-out-strong)]",
            expanded && "rotate-180",
          )}
        />
      </button>

      <div
        aria-hidden={!expanded}
        inert={!expanded}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-[260ms] ease-[var(--ease-out-strong)]",
          expanded ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="px-2.5 pb-2.5">
            <div className="flex items-center gap-1.5 rounded-xl bg-[var(--card)]/70 px-1.5 py-1 ring-1 ring-[var(--edge)]">
              <Input
                value={text}
                readOnly={busy}
                onChange={(e) => { setText(e.target.value); setResult(null) }}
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
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                aria-label="上传小票"
                className="hidden"
                onChange={(e) => {
                  void selectImage(e.target.files?.[0])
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
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                disabled={locked || (!file && !text.trim())}
                onClick={() => void handleRecognize()}
                className="h-8 px-3 text-[12px]"
              >
                {confirmSend ? "确认识别" : "识别"}
              </Button>
            </div>

            {locked && (
              <div
                role="status"
                aria-live="polite"
                className="mt-1.5 flex items-center gap-1.5 px-1.5 text-[11.5px] text-[var(--muted)]"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
                <span>{compressing ? "正在压缩图片…" : file ? "正在识别小票金额、商户与分类…" : "正在解析金额与分类…"}</span>
              </div>
            )}

            {confirmSend && (
              <p role="status" className="mt-2 px-1 text-xs text-[var(--muted)]">草稿已保留。确认后将发送{file ? "小票图片和文字" : "文字"}给默认服务商。</p>
            )}
            {!confirmSend && !file && !locked && !result && (
              <p className="mt-2 px-1 text-xs text-[var(--muted)]">粘贴或拖入截图，也可点击相机拍照选图</p>
            )}
            <AiReceiptPreview
              receipt={file}
              result={result}
              disabled={locked}
              onSettings={() => setSettings(true)}
              onRemove={() => { setFile(null); setResult(null) }}
              onApply={(draft) => { onApply(draft); setResult(null) }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
