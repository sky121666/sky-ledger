import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { useAnalyticsTags, type AnalyticsFlowType, type AnalyticsPeriod } from "./api"

const flows: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function TagAnalyticsCard({ period, monthValue, span = 12 }: {
  period: AnalyticsPeriod; monthValue: string; span?: 5 | 7 | 12
}) {
  const [type, setType] = useState<AnalyticsFlowType>("expense")
  const { data, isLoading, isError } = useAnalyticsTags(period, monthValue, type)
  const rows = data?.items ?? []
  const peak = Math.max(0, ...rows.map(r => Math.max(0, Number(r.percent) || 0)))

  const list = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState(false)

  useLayoutEffect(() => {
    const node = list.current
    if (!node) return
    const update = () => setFade(node.scrollHeight - node.clientHeight - node.scrollTop > 1)
    update()
    node.addEventListener("scroll", update, { passive: true })
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update)
    observer?.observe(node)
    return () => {
      node.removeEventListener("scroll", update)
      observer?.disconnect()
    }
  }, [data])

  function ledgerUrl(tag: string) {
    const params = new URLSearchParams({ tag })
    if (type === "income") params.set("type", "income")
    if (period === "month") params.set("month", monthValue)
    else {
      const year = monthValue.slice(0, 4)
      params.set("start", `${year}-01-01`)
      params.set("end", `${year}-12-31`)
    }
    return `/ledger?${params}`
  }

  return (
    <BentoCard span={span} title="标签分析" className="min-w-0"
      action={<SegmentedControl value={type} onChange={setType} items={flows} />}>
      {!rows.length && (
        <p className="py-12 text-center text-sm text-[var(--muted)]">
          {isLoading ? "加载中…" : isError ? "标签数据加载失败" : "暂无标签数据"}
        </p>
      )}
      <div ref={list} className="flex flex-col gap-1.5 max-h-96 overflow-y-auto pb-3"
        style={fade ? { maskImage: "linear-gradient(to bottom, black calc(100% - 2rem), transparent)" } : undefined}>
        {rows.map((r) => (
          <Link key={r.tag} to={ledgerUrl(r.tag)}
            className="relative flex shrink-0 items-center justify-between gap-2 overflow-hidden rounded-[var(--radius-slot)] px-3 py-2.5 text-sm no-underline hover:ring-1 hover:ring-[var(--edge-strong)] focus-visible:outline-offset-[-2px]">
            <span aria-hidden className="pointer-events-none absolute inset-y-0.5 left-0 rounded-[var(--radius-slot)] bg-[var(--accent-soft)] transition-[width] duration-300"
              style={{ width: `${peak > 0 && r.percent > 0 ? Math.min(100, (r.percent / peak) * 100) : 0}%` }} />
            <span className="relative z-[1] flex min-w-0 items-center gap-2">
              <span className="truncate text-[var(--ink)] font-medium">#{r.tag}</span>
            </span>
            <span className="relative z-[1] flex shrink-0 items-center gap-2.5 tabular-nums">
              <span className="text-xs text-[var(--muted)]">{r.tx_count} 笔 · {Number(r.percent).toFixed(1)}%</span>
              <MoneyText value={r.amount_cents} />
            </span>
          </Link>
        ))}
      </div>
    </BentoCard>
  )
}
