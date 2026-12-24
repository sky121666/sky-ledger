import { useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { monoOpacity } from "@/components/bento/chartPalette"
import { Badge } from "@/components/ui"
import { useApp } from "@/core"
import { useIsMobile } from "@/lib/useScrollFold"
import { ledgerPeriod, type AnalyticsPeriod } from "./api"
import { MobileCashFlowView } from "./MobileCashFlowView"
import { buildSankeyLayout, type SankeyNode, type SankeyRows } from "./sankeyLayout"

type Props = SankeyRows & { period: AnalyticsPeriod; monthValue: string; start?: string; end?: string }

function NodeName({ name }: { name: string }) {
  const chars = Array.from(name)
  if (chars.length <= 7) return <tspan>{name}</tspan>
  return <tspan textLength="84" lengthAdjust="spacingAndGlyphs">{chars.slice(0, 7).join("")}…</tspan>
}

export function CashFlowSankeyCard({ incomeRows, expenseRows, period, monthValue, start, end }: Props) {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const { hide_amounts: hidden, accent } = useApp().prefs
  const mono = accent === "mono"
  const layout = useMemo(() => buildSankeyLayout({ incomeRows, expenseRows }), [incomeRows, expenseRows])
  const { sources, targets, links, totalFlow, savingsCents, incomeTotal: incomeNet } = layout
  const savingsBase = incomeNet > 0 ? incomeNet : totalFlow
  const savingsRate = savingsBase > 0 ? savingsCents / savingsBase * 100 : 0
  const [hover, setHover] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const nodes = [...sources, ...targets]
  const active = isMobile ? undefined : [...nodes, ...links].find(item => item.id === (hover ?? focus))
  const label = !active ? "总流量" : "name" in active ? active.name : `${active.sourceName} → ${active.targetName}`
  const percent = (share: number) => hidden ? "••••" : `${share.toFixed(1)}%`

  function drill(node: SankeyNode) {
    if (node.kind !== "category" || !node.categoryId) return
    const params = new URLSearchParams()
    if (node.side === "source") params.set("type", "income")
    for (const [key, value] of Object.entries(ledgerPeriod(period, monthValue, start, end))) params.set(key, value)
    params.set("category_id", String(node.categoryId))
    navigate(`/ledger?${params}`)
  }

  return (
    <BentoCard span={12} title="资金流向" className="min-w-0"
      action={<span className="text-xs text-[var(--muted)]">{period === "custom" ? "区间流向" : period === "year" ? "全年流向" : "本月流向"}</span>}>
      {!totalFlow ? (
        <p className="py-12 text-center text-sm text-[var(--muted)]">暂无收支流向数据</p>
      ) : (
        <>
          <div className="min-h-[52px]">
            <div className="truncate text-xs text-[var(--muted)]" title={label}>{label}</div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <MoneyText big value={active?.value ?? totalFlow} className="min-w-0 break-all" />
              {active ? (
                <Badge>占总流量 {percent(active.share)}</Badge>
              ) : savingsCents < 0 ? (
                <Badge tone="danger">动用存款 <MoneyText value={-savingsCents} /></Badge>
              ) : (
                <Badge tone="accent">储蓄率 {percent(savingsRate)}</Badge>
              )}
            </div>
          </div>
          {isMobile ? (
            <MobileCashFlowView layout={layout} hidden={hidden} mono={mono} onDrill={drill} />
          ) : (
            <svg viewBox="0 0 760 288" className="h-auto w-full select-none" role="img" aria-label="收支资金流向图">
              {links.map(link => {
                const related = active && [link.id, link.sourceId, link.targetId].includes(active.id)
                const target = targets.find(node => node.id === link.targetId)!
                return (
                  <path key={link.id} d={link.path} fill={mono ? "var(--ink)" : link.color}
                    fillOpacity={!active ? 0.34 : related ? 0.72 : 0.1}
                    opacity={mono && !active ? monoOpacity(target.index) : 1}
                    onMouseEnter={() => setHover(link.id)} onMouseLeave={() => setHover(null)} />
                )
              })}
              {nodes.map(node => {
                const left = node.side === "source"
                const clickable = node.kind === "category" && Boolean(node.categoryId)
                const center = node.y + node.h / 2
                return (
                  <g key={node.id} onMouseEnter={() => setHover(node.id)} onMouseLeave={() => setHover(null)}
                    {...(clickable ? {
                      role: "button", tabIndex: 0, "aria-label": node.name, className: "cursor-pointer",
                      onFocus: () => setFocus(node.id), onBlur: () => setFocus(null),
                      onClick: () => drill(node),
                      onKeyDown: (event: React.KeyboardEvent<SVGGElement>) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          drill(node)
                        }
                      },
                    } : {})}>
                    <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={node.rx}
                      fill={mono ? "var(--ink)" : node.color} fillOpacity={mono ? monoOpacity(node.index) : 1} />
                    <rect x={left ? 0 : node.x} y={center - 9} width={148} height={18} fill="transparent" />
                    <text x={left ? node.x - 10 : node.x + node.w + 10} y={center} dominantBaseline="middle"
                      fontSize="12" fill="var(--ink)" textAnchor={left ? "end" : "start"}>
                      <NodeName name={node.name} />
                      <tspan dx="4" fill="var(--muted)">{hidden ? "••••" : node.share > 0 && node.share < 1 ? "<1%" : `${node.share.toFixed(0)}%`}</tspan>
                    </text>
                  </g>
                )
              })}
            </svg>
          )}
        </>
      )}
    </BentoCard>
  )
}
