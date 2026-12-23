import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { useAnalyticsTags, type AnalyticsFlowType, type AnalyticsPeriod } from "./api"

const flows: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function TagAnalyticsCard({ period, monthValue }: { period: AnalyticsPeriod; monthValue: string }) {
  const [type, setType] = useState<AnalyticsFlowType>("expense")
  const { data, isLoading, isError } = useAnalyticsTags(period, monthValue, type)
  const rows = data?.items ?? []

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
    <BentoCard span={5} title="标签分析" className="min-w-0"
      action={<SegmentedControl value={type} onChange={setType} items={flows} />}>
      {!rows.length && (
        <p className="py-12 text-center text-sm text-[var(--muted)]">
          {isLoading ? "加载中…" : isError ? "标签数据加载失败" : "暂无标签数据"}
        </p>
      )}
      <div ref={list} className="max-h-96 overflow-y-auto pb-3"
        style={fade ? { maskImage: "linear-gradient(to bottom, black calc(100% - 2rem), transparent)" } : undefined}>
        {rows.map((r) => (
          <Link key={r.tag} to={ledgerUrl(r.tag)}
            className="block rounded-[var(--radius-slot)] px-2 py-2.5 text-sm hover:bg-[var(--slot)] focus-visible:outline-offset-[-2px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[var(--muted)]">#{r.tag}</span>
              <MoneyText value={r.amount_cents} className="max-w-[65%] truncate" />
            </div>
            <div className="mt-1 flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
                <div className="h-full rounded-[var(--radius-chip)] bg-[var(--accent)]"
                  style={{ width: `${Math.min(100, Math.max(0, r.percent))}%` }} />
              </div>
              <span className="text-xs text-[var(--muted)] tabular-nums">
                {r.tx_count} 笔 · {Number(r.percent).toFixed(1)}%
              </span>
            </div>
          </Link>
        ))}
      </div>
    </BentoCard>
  )
}
