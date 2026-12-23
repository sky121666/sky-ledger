import { useMemo, useState, type ReactNode } from "react"
import { Badge, Card, CardHeader, CardTitle, EmptyState } from "@/components/ui"
import { cn } from "@/lib/utils"
import { formatBlockMoney, formatCompactCents } from "./formatBlockMoney"
import {
  buildGenericSankeyLayout, type SankeyComputedLink, type SankeyComputedNode,
  type SankeyInputLink, type SankeyInputNode,
} from "./sankeyMath"

export interface SankeyFlowCardProps {
  title?: ReactNode
  periodLabel?: ReactNode
  sources: readonly SankeyInputNode[]
  targets: readonly SankeyInputNode[]
  links: readonly SankeyInputLink[]
  totalCents: number
  savingsCents?: number
  hidden?: boolean
  mono?: boolean
  emptyText?: string
  onSelectNode?: (node: SankeyComputedNode) => void
  className?: string
}

type Part = SankeyComputedLink | SankeyComputedNode

function key(part: Part) {
  return "side" in part ? `${part.side}:${part.id}` : part.id
}

function touches(node: SankeyComputedNode, link: SankeyComputedLink) {
  return node.id === (node.side === "source" ? link.sourceId : link.targetId)
}

export function SankeyFlowCard({
  title = "资金流向", periodLabel, sources, targets, links, totalCents, savingsCents,
  hidden, mono, emptyText = "暂无收支流向数据", onSelectNode, className,
}: SankeyFlowCardProps) {
  const layout = useMemo(() => buildGenericSankeyLayout({ sources, targets, links }), [sources, targets, links])
  const [hover, setHover] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const nodes = [...layout.sources, ...layout.targets]
  const active = [...nodes, ...layout.links].find(part => key(part) === (hover ?? focus))
  const related = layout.links.filter(link => active && ("side" in active ? touches(active, link) : active === link))
  function percent(cents: number) {
    if (hidden) return "••••"
    const pct = totalCents > 0 ? cents / totalCents * 100 : 0
    return pct > 0 && pct < 1 ? "<1%" : `${pct.toFixed(1)}%`
  }
  function interactions(part: Part) {
    return {
      tabIndex: 0,
      "aria-label": part.label,
      onMouseEnter: () => setHover(key(part)),
      onMouseLeave: () => setHover(null),
      onFocus: () => setFocus(key(part)),
      onBlur: () => setFocus(null),
    }
  }
  return (
    <Card className={cn("tabular-nums", className)}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <span className="text-xs text-[var(--muted)]">{periodLabel}</span>
      </CardHeader>
      {!(totalCents > 0) || !layout.links.length ? <EmptyState size="card" title={emptyText} /> : (
        <>
          <div aria-live="polite">
            <div className="truncate text-xs text-[var(--muted)]">{active?.label ?? "总流量"}</div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="min-w-0 break-all text-3xl tracking-tight">
                {formatBlockMoney(active?.valueCents ?? totalCents, { hidden })}
              </strong>
              {active ? <Badge>占总流量 {percent(active.valueCents)}</Badge>
                : savingsCents == null ? null : savingsCents < 0
                  ? <Badge tone="danger">动用存款 {formatBlockMoney(-savingsCents, { hidden })}</Badge>
                  : <Badge tone="accent">储蓄率 {percent(savingsCents)}</Badge>}
            </div>
          </div>
          <svg viewBox="0 0 760 288" role="group" aria-label="收支资金流向图" className="h-auto w-full select-none">
            {layout.links.map(link => (
              <path key={link.id} {...interactions(link)} role="img" d={link.path}
                className="focus-visible:stroke-[var(--accent)]"
                fill={mono ? "var(--ink)" : link.color}
                fillOpacity={!active ? 0.32 : related.includes(link) ? 0.68 : 0.08} />
            ))}
            {nodes.map(node => {
              const left = node.side === "source"
              const center = node.y + node.h / 2
              const lit = !active || active === node || related.some(link => touches(node, link))
              const chars = Array.from(node.label)
              const name = chars.length > 6 ? chars.slice(0, 5).join("") + "…" : node.label
              return (
                <g key={key(node)} {...interactions(node)} role={onSelectNode ? "button" : "img"}
                  opacity={lit ? 1 : 0.35} className={cn("focus-visible:outline-[var(--accent)]", onSelectNode && "cursor-pointer")}
                  onClick={() => onSelectNode?.(node)}
                  onKeyDown={event => {
                    if (onSelectNode && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault()
                      onSelectNode(node)
                    }
                  }}>
                  <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={4} fill={mono ? "var(--ink)" : node.color} />
                  <rect x={left ? 0 : node.x} y={center - 9} width={148} height={18} fill="transparent" />
                  <text x={left ? node.x - 8 : node.x + node.w + 8} y={center} dominantBaseline="middle"
                    textAnchor={left ? "end" : "start"} fontSize={12} fill="var(--ink)">
                    {name}<tspan dx={4} fill="var(--muted)">{percent(node.valueCents)}</tspan>
                  </text>
                  {!hidden && <title>{node.label} · {node.valueCents < 1000000 ? formatBlockMoney(node.valueCents) : `¥${formatCompactCents(node.valueCents)}`}</title>}
                </g>
              )
            })}
          </svg>
        </>
      )}
    </Card>
  )
}
