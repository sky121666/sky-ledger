import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import type { useQuickDraft } from "./useQuickDraft"

type Draft = ReturnType<typeof useQuickDraft>

// 按实际回填结果比较，避免高亮被手动选择或默认值规则覆盖的建议。
export function useAiFeedback(draft: Draft) {
  const previous = useRef<Draft | null>(null)
  const [changed, setChanged] = useState<{ key: string; amount: boolean; category: boolean; account: boolean }>()
  useLayoutEffect(() => {
    const before = previous.current
    if (!before) return
    previous.current = null
    setChanged({
      key: draft.idempotencyKey,
      amount: before.amountRaw !== draft.amountRaw,
      category: before.categoryId !== draft.categoryId,
      account: before.accountId !== draft.accountId,
    })
  }, [draft])
  useEffect(() => {
    if (!changed) return
    const timer = window.setTimeout(() => setChanged(undefined), 600)
    return () => window.clearTimeout(timer)
  }, [changed])
  function applyAI(result: Parameters<Draft["applyAI"]>[0]) {
    previous.current = draft
    draft.applyAI(result)
  }
  return { changed: changed?.key === draft.idempotencyKey ? changed : undefined, applyAI }
}

export function AiStagePreview({ compressing, busy, ready, image }: {
  compressing: boolean
  busy: boolean
  ready: boolean
  image: boolean
}) {
  const current = compressing ? 0 : busy ? 1 : ready ? 2 : -1
  if (current < 0) return null
  const message = compressing ? "正在压缩图片…" : busy
    ? image ? "正在识别小票金额、商户与分类…" : "正在解析金额与分类…"
    : "识别完成，待填入表单"
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{message}</span>
      <div aria-hidden="true" className="mt-2 flex items-center gap-2 px-1 text-[11px] text-[var(--muted)]">
        {["压缩图片", "AI 解析", "待填入"].map((label, index) => {
          if (!index && !image && !compressing) return null
          return (
            <span key={label} className={cn("flex items-center gap-1", index <= current && "text-[var(--accent-ink)]")}>
              <svg width="26" height="10" viewBox="0 0 26 10" className={cn(index <= current && "text-[var(--accent)]")}>
                <path d="M1 5h14" stroke="currentColor" opacity=".45" />
                <circle cx="21" cy="5" r="3.5" stroke="currentColor" fill={index <= current ? "currentColor" : "none"}
                  className={cn(index === current && !ready && "motion-safe:animate-pulse")} />
              </svg>
              {label}
            </span>
          )
        })}
      </div>
    </div>
  )
}
