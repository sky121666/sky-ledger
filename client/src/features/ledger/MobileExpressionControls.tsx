import { useState } from "react"

export function MobileExpressionControls({
  value,
  onInsert,
}: {
  value: string
  onInsert: (operator: "+" | "-") => void
}) {
  const [expanded, setExpanded] = useState(false)

  return (
    <>
      <div className="mt-2 flex items-center justify-between gap-2 md:hidden">
        <span className="text-[11px] text-[var(--muted)]">支持连续加减</span>
        <button
          type="button"
          aria-expanded={expanded}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setExpanded((current) => !current)}
          className="h-8 rounded-full border border-[var(--edge)] bg-[var(--card)] px-3 text-[11.5px] font-medium text-[var(--muted)] shadow-sm motion-safe:transition-[color,background-color,scale] motion-safe:active:scale-[0.95] [@media(hover:hover)]:hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {expanded ? "收起算式" : "输入算式"}
        </button>
      </div>
      {expanded && (
        <div className="mt-2 flex items-center gap-1.5 md:hidden">
          {([ ["+", "插入加号", "＋"], ["-", "插入减号", "−"] ] as const).map(([operator, label, symbol]) => (
            <button
              key={operator}
              type="button"
              aria-label={label}
              disabled={!value.trim()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onInsert(operator)}
              className="h-9 min-w-11 rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--card)] px-3 text-[15px] font-semibold text-[var(--ink)] shadow-sm motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.95] disabled:opacity-40 [@media(hover:hover)]:hover:bg-[var(--slot-hover)]"
            >
              {symbol}
            </button>
          ))}
          <span className="text-[11px] text-[var(--muted)]">输入数字后点运算符</span>
        </div>
      )}
    </>
  )
}
