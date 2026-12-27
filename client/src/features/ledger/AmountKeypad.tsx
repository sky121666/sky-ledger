import { useEffect, useState, type SyntheticEvent } from "react"
import { ChevronDown, Delete, Loader2, Plus, Trash2 } from "lucide-react"
import { hapticTap } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { applyAmountKey, evalAmountExpression, hasAmountOperator, type AmountKey } from "./amountExpr"

const KEYS: AmountKey[] = [
  "7", "8", "9", "⌫",
  "4", "5", "6", "＋",
  "1", "2", "3", "−",
  "C", "0", ".",
]
const LABELS: Partial<Record<AmountKey, string>> = {
  "⌫": "退格", "＋": "加", "−": "减", C: "清空",
}
const preventFocus = (e: SyntheticEvent) => e.preventDefault()
const baseKey =
  "flex h-11 items-center justify-center rounded-[var(--radius-slot)] font-semibold tabular-nums outline-none select-none motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-45"
const utilBtn =
  "inline-flex h-8 items-center gap-1 rounded-[var(--radius-chip)] px-2.5 text-xs font-medium motion-safe:transition-colors active:opacity-80 disabled:pointer-events-none disabled:opacity-45"

export function AmountKeypad({
  value, onChange, busy, blocked, emptyNext, submitting, formId, onContinue, onDelete, onCollapse,
}: {
  value: string
  onChange: (value: string) => void
  busy: boolean
  blocked: boolean
  emptyNext: boolean
  submitting: boolean
  formId: string
  onContinue?: () => void
  onDelete?: () => void
  onCollapse?: () => void
}) {
  const [error, setError] = useState("")
  useEffect(() => setError(""), [value])
  const hasOp = hasAmountOperator(value)

  function press(key: AmountKey) {
    hapticTap(key === "=" ? "medium" : "light")
    try {
      if (key === "=") {
        const result = evalAmountExpression(value)
        if (result.cents <= 0) {
          setError("金额必须大于零")
          return
        }
        if (result.formatted !== value) onChange(result.formatted)
        return
      }
      const next = applyAmountKey(value, key)
      if (next !== value) onChange(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : "金额格式无效")
    }
  }

  return (
    <div role="group" aria-label="数字键盘" data-vaul-no-drag className="grid gap-1.5 bg-[var(--card)] select-none">
      {error && (
        <p role="alert" className="m-0 rounded-[var(--radius-slot)] bg-[var(--danger-soft)] px-2.5 py-1 text-xs font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      {(onDelete || onContinue || onCollapse) && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-1.5">
            {onDelete && (
              <button type="button" aria-label="删除交易" disabled={busy || blocked}
                onPointerDown={preventFocus} onMouseDown={preventFocus} onClick={onDelete}
                className={cn(utilBtn, "bg-[var(--danger-soft)] text-[var(--danger)]")}>
                <Trash2 size={13.5} strokeWidth={1.75} /><span>删除</span>
              </button>
            )}
            {onContinue && (
              <button type="button" disabled={busy || emptyNext}
                onPointerDown={preventFocus} onMouseDown={preventFocus}
                onClick={() => { hapticTap("medium"); onContinue() }}
                className={cn(utilBtn, "bg-[var(--slot)] text-[var(--ink-secondary)] ring-1 ring-[var(--edge)]")}>
                <Plus size={13.5} strokeWidth={1.75} /><span>再记一笔</span>
              </button>
            )}
          </div>
          {onCollapse && (
            <button type="button" aria-label="收起键盘"
              onPointerDown={preventFocus} onMouseDown={preventFocus}
              onClick={() => { hapticTap("light"); onCollapse() }}
              className={cn(utilBtn, "px-2 text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--ink)]")}>
              <span>收起</span><ChevronDown size={14} strokeWidth={1.75} />
            </button>
          )}
        </div>
      )}
      <div className="grid grid-cols-4 gap-1.5 rounded-[var(--radius-card)] bg-[var(--slot)] p-1.5 ring-1 ring-[var(--edge)]">
        {KEYS.map((key) => {
          const isOp = key === "⌫" || key === "＋" || key === "−"
          return (
            <button
              key={key}
              type="button"
              aria-label={LABELS[key]}
              disabled={busy}
              onPointerDown={preventFocus}
              onMouseDown={preventFocus}
              onClick={() => press(key)}
              className={cn(
                baseKey,
                isOp
                  ? "bg-[var(--slot-hover)]/85 text-[18px] text-[var(--ink-secondary)] ring-1 ring-[var(--edge)]/80 active:bg-[var(--edge)]/70"
                  : key === "C"
                    ? "bg-[var(--card)] text-[14px] text-[var(--muted)] shadow-[0_1px_0_var(--edge)] ring-1 ring-[var(--edge)]/75 active:bg-[var(--slot-hover)]"
                    : "bg-[var(--card)] text-[18px] text-[var(--ink)] shadow-[0_1px_0_var(--edge)] ring-1 ring-[var(--edge)]/75 active:bg-[var(--slot-hover)]",
              )}
            >
              {key === "⌫" ? <Delete size={18} strokeWidth={1.75} aria-hidden /> : key}
            </button>
          )
        })}
        {hasOp ? (
          <button key="eval" type="button" aria-label="计算结果" disabled={busy}
            onPointerDown={preventFocus} onMouseDown={preventFocus}
            onClick={(e) => { e.preventDefault(); press("=") }}
            className={cn(baseKey, "btn-primary-key text-[20px]")}>
            =
          </button>
        ) : (
          <button key="submit" type="submit" form={formId} disabled={busy || blocked || emptyNext}
            onPointerDown={preventFocus} onMouseDown={preventFocus}
            onClick={() => hapticTap("medium")} aria-busy={submitting || undefined}
            className={cn(baseKey, "btn-primary-key text-[14.5px]")}>
            {submitting ? <Loader2 size={16} strokeWidth={1.75} className="animate-spin" aria-hidden /> : "保存"}
          </button>
        )}
      </div>
    </div>
  )
}
