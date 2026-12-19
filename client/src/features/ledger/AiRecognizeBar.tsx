import { useRef, useState } from "react"
import { Camera, Check, ChevronDown, Sparkles, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button, Input } from "@/components/ui"
import { notify } from "@/core"
import type { QuickEntryDraft } from "@/types/api"
import { recognizeQuickEntry } from "./api"

export function AiRecognizeBar({
  initialText = "",
  onApply,
}: {
  initialText?: string
  onApply: (draft: QuickEntryDraft) => void
}) {
  const [expanded, setExpanded] = useState(Boolean(initialText))
  const [text, setText] = useState(initialText)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<QuickEntryDraft | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleRecognize = async () => {
    if (!text.trim() && !file) {
      notify("请输入一句话或选择小票图片")
      return
    }
    setBusy(true)
    setDraft(null)
    try {
      const parsed = await recognizeQuickEntry(text, file)
      setDraft(parsed)
    } catch {
      notify("未能识别，已保留手填内容")
    } finally {
      setBusy(false)
    }
  }

  if (!expanded) {
    return (
      <div className="mb-3">
        <Button
          variant="soft"
          size="sm"
          onClick={() => setExpanded(true)}
          className="w-full justify-between rounded-2xl px-3.5 text-[var(--muted)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles size={14} className="text-[var(--accent)]" />
            <span>AI 一句话 / 小票识别</span>
          </span>
          <ChevronDown size={14} />
        </Button>
      </div>
    )
  }

  return (
    <div className="mb-3 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/75 p-2.5">
      <div className="flex items-center gap-1.5">
        <Sparkles size={14} className="ml-1 shrink-0 text-[var(--accent)]" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              void handleRecognize()
            }
          }}
          placeholder="例如：昨天午饭 28 元"
          className="h-8 border-0 bg-transparent px-1.5 text-[13px] shadow-none focus:bg-transparent focus:ring-0"
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          aria-label="上传小票"
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
        <Button
          variant="icon"
          size="icon-sm"
          aria-label="上传小票图片"
          onClick={() => fileRef.current?.click()}
          className={file ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]" : undefined}
        >
          <Camera size={14} />
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() => void handleRecognize()}
          className="h-8 px-3 text-[12px]"
        >
          {busy ? "识别中…" : "识别"}
        </Button>
        <Button
          variant="icon"
          size="icon-sm"
          aria-label="收起 AI 识别"
          onClick={() => {
            setExpanded(false)
            setDraft(null)
          }}
        >
          <X size={13} />
        </Button>
      </div>

      {file && (
        <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 text-[11.5px] text-[var(--muted)]">
          <span className="truncate">{file.name}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFile(null)
              if (fileRef.current) fileRef.current.value = ""
            }}
            className="h-6 px-1.5 text-[11px]"
          >
            移除
          </Button>
        </div>
      )}

      {draft && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2">
          <div className="min-w-0 flex-1 text-[12.5px]">
            <div className="flex items-center gap-1.5 font-medium text-[var(--ink)]">
              <span className="truncate">{draft.remark || draft.suggested_category_name || "识别结果"}</span>
              <MoneyText value={draft.amount_cents} className="shrink-0 text-[var(--accent-ink)]" />
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-[var(--muted)]">
              {[draft.suggested_category_name, draft.occurred_on].filter(Boolean).join(" · ")}
            </div>
          </div>
          <Button
            variant="accent"
            size="sm"
            onClick={() => {
              onApply(draft)
              setDraft(null)
            }}
          >
            <Check size={13} />
            <span>回填</span>
          </Button>
        </div>
      )}
    </div>
  )
}
