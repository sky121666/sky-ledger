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
  const row = "relative flex w-full items-center gap-2 rounded-[var(--radius-slot)] px-3 py-2.5 text-left text-sm"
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
              <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 rounded-[var(--radius-slot)] opacity-15 motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-[var(--ease-out-strong)]"
                style={{ width: `${width}%`, backgroundColor: item.color ?? "var(--accent)" }} />
              {item.icon && <span className="relative">{item.icon}</span>}
              <span className="relative min-w-0 flex-1 truncate font-medium">{item.label}</span>
              {item.count != null && <span className="relative text-xs text-[var(--muted)]">{item.count} 笔</span>}
              <strong className="relative font-semibold">
                {hidden ? "••••" : percent ? `${share.toFixed(1)}%` : formatBlockMoney(item.valueCents)}
              </strong>
            </>
          )
          return onSelect ? (
            <button type="button" key={item.id} onClick={() => onSelect(item)}
              className={cn(row, "cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.99] hover:bg-[var(--slot)] active:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]")}>
              {content}
            </button>
          ) : <div key={item.id} className={row}>{content}</div>
        })}
      </div>
    </Container>
  )
}
