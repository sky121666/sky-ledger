import { useEffect, useState } from "react"
import { hapticTap } from "@/lib/haptics"
import { applyAmountKey, type AmountKey } from "./amountExpr"

const keys: AmountKey[] = [
  "7", "8", "9", "⌫",
  "4", "5", "6", "＋",
  "1", "2", "3", "−",
  ".", "0", "C", "=",
]
const labels: Partial<Record<AmountKey, string>> = {
  "⌫": "退格", "＋": "插入加号", "−": "插入减号", C: "清空", "=": "计算结果",
}

export function MobileExpressionControls({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const [expanded, setExpanded] = useState(false)

  const [error, setError] = useState("")
  useEffect(() => setError(""), [value])

  function press(key: AmountKey) {
    hapticTap("light")
    let next: string
    try {
      next = applyAmountKey(value, key)
    } catch (err) {
      setError(err instanceof Error ? err.message : "金额格式无效")
      return
    }
    if (next !== value) onChange(next)
  }

  return (
    <>
      <div className="mt-2 flex items-center justify-between gap-2 md:hidden">
        <span className="text-[11px] text-[var(--muted)]">支持连续加减</span>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="h-8 rounded-full border border-[var(--edge)] bg-[var(--card)] px-3 text-[11.5px] font-medium text-[var(--muted)] shadow-sm motion-safe:transition-[color,background-color,scale] motion-safe:active:scale-[0.95] [@media(hover:hover)]:hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {expanded ? "收起键盘" : "输入算式"}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-[var(--danger)] md:hidden">{error}</p>}
      {expanded && (
        <div className="mt-2 grid grid-cols-4 gap-1.5 md:hidden">
          {keys.map((key) => (
            <button
              key={key}
              type="button"
              aria-label={labels[key]}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => press(key)}
              className="h-9 rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--card)] text-[15px] font-semibold tabular-nums text-[var(--ink)] shadow-sm motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.95] [@media(hover:hover)]:hover:bg-[var(--slot-hover)]"
            >
              {key}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
