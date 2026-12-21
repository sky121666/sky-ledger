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
          className="h-7 rounded-full bg-[var(--card)] px-2.5 text-[11.5px] font-medium text-[var(--muted)] shadow-sm transition-colors hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
              className="h-8 min-w-10 rounded-lg bg-[var(--card)] px-3 text-[15px] font-semibold text-[var(--ink)] shadow-sm transition-colors hover:bg-[var(--slot-hover)] disabled:opacity-40"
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
