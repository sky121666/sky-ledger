import { ChevronRight } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { Card, CardHeader, CardTitle, EmptyState, SegmentedControl } from "@/components/ui"
import { cn } from "@/lib/utils"
import { formatBlockMoney } from "./formatBlockMoney"

export interface BarListItem {
  id: string
  label: string
  valueCents: number
  sharePct?: number
  count?: number
  color?: string
  icon?: ReactNode
}

export interface BarListProps {
  title?: ReactNode
  items: BarListItem[]
  hidden?: boolean
  mode?: "amount" | "percent"
  embedded?: boolean
  allowModeToggle?: boolean
  emptyText?: string
  onSelect?: (item: BarListItem) => void
  action?: ReactNode
  className?: string
}

export function BarList({
  title, items, hidden, mode = "amount", allowModeToggle, embedded, emptyText = "暂无排行数据", onSelect, action, className,
}: BarListProps) {
  const [selected, setSelected] = useState(mode)
  useEffect(() => setSelected(mode), [mode])
  const percent = (allowModeToggle ? selected : mode) === "percent"
  const values = items.map(item => Math.max(0, item.valueCents))
  const peak = Math.max(...values, 0)
  const sum = values.reduce((a, b) => a + b, 0)
  const Container = embedded ? "div" : Card
  const row = "flex w-full items-center gap-3 rounded-[var(--radius-slot)] px-2 py-2 text-left text-sm"
  return (
    <Container className={cn("tabular-nums", className)}>
      {(title || action || allowModeToggle) && (
        <CardHeader className="flex-wrap">
          {title && <CardTitle>{title}</CardTitle>}
          <div className="ml-auto flex items-center gap-2">
            {allowModeToggle && (
              <SegmentedControl value={selected} onChange={setSelected} items={{ amount: "金额", percent: "占比" }} />
            )}
            {action}
          </div>
        </CardHeader>
      )}
      {!items.length && <EmptyState size="card" title={emptyText} />}
      <div className="grid gap-1">
        {items.map((item, index) => {
          const width = peak ? values[index] / peak * 100 : 0
          const share = item.sharePct ?? (sum ? values[index] / sum * 100 : 0)
          const content = (
            <>
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-[13.5px]">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate font-medium text-[var(--ink)]">{item.label}</span>
                    {!hidden && !percent && item.sharePct != null && (
                      <span className="shrink-0 text-[12px] text-[var(--muted)]">{share.toFixed(1)}%</span>
                    )}
                    {item.count != null && <span className="shrink-0 text-xs text-[var(--muted)]">{item.count} 笔</span>}
                  </span>
                  <strong className="shrink-0 font-semibold text-[var(--ink)]">
                    {hidden ? "••••" : percent ? `${share.toFixed(1)}%` : formatBlockMoney(item.valueCents)}
                  </strong>
                </div>
                <div className="mt-1.5 h-[5px] w-full overflow-hidden rounded-full bg-[var(--slot)]">
                  <span aria-hidden className="block h-full rounded-full opacity-90 motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-[var(--ease-out-strong)]"
                    style={{ width: `${width}%`, backgroundColor: item.color ?? "var(--accent)" }} />
                </div>
              </div>
              {onSelect && <ChevronRight aria-hidden size={14} className="shrink-0 text-[var(--muted)]/55" />}
            </>
          )
          return onSelect ? (
            <button type="button" key={item.id} onClick={() => onSelect(item)}
              className={cn(row, "cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.99] hover:bg-[var(--slot)]/65 active:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]")}>
              {content}
            </button>
          ) : <div key={item.id} className={row}>{content}</div>
        })}
      </div>
    </Container>
  )
}
