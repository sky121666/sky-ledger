import { useRef, useState } from "react"
import { Camera, Check, ChevronDown, Sparkles } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button, Input } from "@/components/ui"
import { notify } from "@/core"
import { cn } from "@/lib/utils"
import type { QuickEntryDraft } from "@/types/api"
import { AiHalo } from "./AiHalo"
import { recognizeQuickEntry } from "./api"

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
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<QuickEntryDraft | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev
      if (next) setHaloSeq((seq) => seq + 1)
      else setDraft(null)
      return next
    })
  }

  const handleRecognize = async () => {
    if (!text.trim() && !file) {
      notify("请输入一句话或选择小票图片")
      return
    }
    setHaloSeq((seq) => seq + 1)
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

  return (
    <div
      className={cn(
        "relative mb-3 overflow-hidden rounded-2xl border transition-colors duration-200",
        expanded
          ? "border-[var(--edge)] bg-[var(--slot)]/75"
          : "border-transparent bg-[var(--slot)] hover:bg-[var(--slot-hover)]",
      )}
    >
      <AiHalo trigger={haloSeq} />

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
                loading={busy}
                onClick={() => void handleRecognize()}
                className="h-8 px-3 text-[12px]"
              >
                识别
              </Button>
            </div>

            {busy && (
              <div
                role="status"
                aria-live="polite"
                className="mt-1.5 flex items-center gap-1.5 px-1.5 text-[11.5px] text-[var(--muted)]"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent)]" />
                <span>正在解析金额与分类…</span>
              </div>
            )}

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
        </div>
      </div>
    </div>
  )
}
