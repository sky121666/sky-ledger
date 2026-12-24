import { ArrowDown, ChevronRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { monoOpacity } from "@/components/bento/chartPalette"
import { cn } from "@/lib/utils"
import type { SankeyLayout, SankeyNode } from "./sankeyLayout"

type Props = {
  layout: SankeyLayout
  hidden: boolean
  mono: boolean
  onDrill: (node: SankeyNode) => void
}

function shareText(share: number, hidden: boolean) {
  if (hidden) return "••••"
  return share > 0 && share < 1 ? "<1%" : `${share.toFixed(1)}%`
}

function NodeRow({
  node,
  hidden,
  mono,
  onDrill,
}: {
  node: SankeyNode
  hidden: boolean
  mono: boolean
  onDrill: (node: SankeyNode) => void
}) {
  const clickable = node.kind === "category" && Boolean(node.categoryId)
  const fill = mono ? "var(--ink)" : node.color
  const opacity = mono ? monoOpacity(node.index) : 0.92
  const width = node.value > 0 ? Math.max(2, Math.min(100, node.share)) : 0
  const highlight = node.kind === "savings" || node.kind === "deficit"
  const inner = (
    <div className="flex w-full items-center gap-2.5">
      <span
        aria-hidden
        className="size-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: fill, opacity }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-[13.5px]">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className={cn("truncate font-medium", highlight ? "text-[var(--ink)]" : "text-[var(--ink)]")}>
              {node.name}
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-[var(--muted)]">
              {shareText(node.share, hidden)}
            </span>
          </span>
          <MoneyText
            value={node.value}
            className={cn(
              "shrink-0 text-[13.5px] font-semibold",
              node.kind === "savings" ? "text-[var(--income)]" : node.kind === "deficit" ? "text-[var(--danger)]" : "text-[var(--ink)]",
            )}
          />
        </div>
        <div className="mt-1.5 h-[4px] w-full overflow-hidden rounded-full bg-[var(--slot)]">
          <span
            aria-hidden
            className="block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-[var(--ease-out-strong)]"
            style={{ width: `${width}%`, backgroundColor: fill, opacity }}
          />
        </div>
      </div>
      {clickable && <ChevronRight aria-hidden size={14} className="shrink-0 text-[var(--muted)]/55" />}
    </div>
  )
  const cls = "rounded-[var(--radius-slot)] px-2 py-2 text-left"
  return clickable ? (
    <button
      type="button"
      onClick={() => onDrill(node)}
      className={cn(cls, "w-full cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] hover:bg-[var(--slot)]/65 active:bg-[var(--slot)] motion-safe:active:scale-[0.99]")}
    >
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  )
}

export function MobileCashFlowView({ layout, hidden, mono, onDrill }: Props) {
  const { sources, targets, totalFlow, expenseTotal, savingsCents } = layout
  const deficit = savingsCents < 0
  const balanceLabel = deficit ? "动用存款" : "本期储蓄"
  const balanceValue = Math.abs(savingsCents)
  const expenseShare = totalFlow ? (expenseTotal / totalFlow) * 100 : 0
  const balanceShare = totalFlow ? (balanceValue / totalFlow) * 100 : 0

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div
        role="img"
        aria-label="收支分配比例条"
        className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-[var(--slot)]"
      >
        {targets.map((node) => (
          <span
            key={node.id}
            style={{
              flexGrow: node.value,
              flexBasis: 0,
              backgroundColor: mono ? "var(--ink)" : node.color,
              opacity: mono ? monoOpacity(node.index) : 0.92,
            }}
            className="h-full min-w-[4px] first:rounded-l-full last:rounded-r-full"
          />
        ))}
      </div>

      <div className="grid grid-cols-2 divide-x divide-[var(--edge)] rounded-[var(--radius-slot)] bg-[var(--slot)]/65 py-2.5">
        <div className="px-3">
          <div className="flex items-baseline justify-between gap-1 text-[11.5px] text-[var(--muted)]">
            <span>总支出</span>
            <span className="tabular-nums">{shareText(expenseShare, hidden)}</span>
          </div>
          <MoneyText value={expenseTotal} className="mt-0.5 block text-[14.5px] font-semibold text-[var(--ink)]" />
        </div>
        <div className="px-3">
          <div className="flex items-baseline justify-between gap-1 text-[11.5px] text-[var(--muted)]">
            <span>{balanceLabel}</span>
            <span className="tabular-nums">{shareText(balanceShare, hidden)}</span>
          </div>
          <MoneyText
            value={balanceValue}
            className={cn("mt-0.5 block text-[14.5px] font-semibold", deficit ? "text-[var(--danger)]" : "text-[var(--income)]")}
          />
        </div>
      </div>

      <section aria-label="资金来源" className="flex flex-col gap-0.5">
        <h3 className="m-0 px-2 pb-1 text-[11.5px] font-medium text-[var(--muted)]">资金来源</h3>
        {sources.map((node) => (
          <NodeRow key={node.id} node={node} hidden={hidden} mono={mono} onDrill={onDrill} />
        ))}
      </section>

      <div className="flex items-center gap-2 px-2 text-[11px] text-[var(--muted)]">
        <span className="h-px flex-1 bg-[var(--edge)]" />
        <span className="inline-flex items-center gap-1"><ArrowDown aria-hidden size={12} />流向</span>
        <span className="h-px flex-1 bg-[var(--edge)]" />
      </div>

      <section aria-label="资金去向" className="flex flex-col gap-0.5">
        <h3 className="m-0 px-2 pb-1 text-[11.5px] font-medium text-[var(--muted)]">资金去向</h3>
        {targets.map((node) => (
          <NodeRow key={node.id} node={node} hidden={hidden} mono={mono} onDrill={onDrill} />
        ))}
      </section>
    </div>
  )
}
