import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { BentoCard, MoneyText, resolveIconColor, resolveTagColors } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { useApiList } from "@/core"
import type { Tag } from "@/types/api"
import { ledgerPeriod, useAnalyticsTags, type AnalyticsFlowType, type AnalyticsPeriod } from "./api"

const flows: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function TagAnalyticsCard({
  period,
  monthValue,
  start,
  end,
  span = 12,
  embedded = false,
  flowType,
}: {
  period: AnalyticsPeriod
  monthValue: string
  start?: string
  end?: string
  span?: 5 | 7 | 12
  embedded?: boolean
  flowType?: AnalyticsFlowType
}) {
  const [internalType, setInternalType] = useState<AnalyticsFlowType>("expense")
  const type = flowType ?? internalType
  const { data, isLoading, isError } = useAnalyticsTags(period, monthValue, type, start, end)
  const tagItems = useApiList<Tag>("tags")
  const colorByName = new Map(
    tagItems.filter((t): t is Tag => typeof t?.name === "string" && Boolean(t.color)).map((t) => [t.name, t.color!]),
  )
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
    for (const [key, value] of Object.entries(ledgerPeriod(period, monthValue, start, end))) params.set(key, value)
    return `/ledger?${params}`
  }

  const body = (
    <>
      {!rows.length && (
        <p className="py-12 text-center text-sm text-[var(--muted)]">
          {isLoading ? "加载中…" : isError ? "标签数据加载失败" : "暂无标签数据"}
        </p>
      )}
      <div ref={list} className="flex flex-col gap-1.5 max-h-96 overflow-y-auto pb-3"
        style={fade ? { maskImage: "linear-gradient(to bottom, black calc(100% - 2rem), transparent)" } : undefined}>
        {rows.map((r) => {
          const rawColor = colorByName.get(r.tag)
          const tint = resolveTagColors(rawColor)
          const dotColor = tint?.color ?? resolveIconColor("tag", r.tag, rawColor)
          return (
            <Link key={r.tag} to={ledgerUrl(r.tag)}
              className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 overflow-hidden rounded-[var(--radius-slot)] px-3 py-2.5 text-sm no-underline hover:ring-1 hover:ring-[var(--edge-strong)] focus-visible:outline-offset-[-2px]">
              <span className="flex min-w-0 items-center gap-2">
                <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" className="shrink-0">
                  <circle cx="4" cy="4" r="4" fill={dotColor} />
                </svg>
                <span className="[text-autospace:no-autospace] truncate text-[var(--ink)] font-medium">#{r.tag}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2.5 tabular-nums">
                <span className="text-xs text-[var(--muted)]">{r.tx_count} 笔 · {Number(r.percent).toFixed(1)}%</span>
                <MoneyText value={r.amount_cents} />
              </span>
              <span className="col-span-2 h-[5px] overflow-hidden rounded-full bg-[var(--slot)]">
                <span aria-hidden className="block h-full rounded-full bg-[var(--accent)] motion-safe:transition-[width] motion-safe:duration-300"
                  style={{
                    width: `${peak > 0 && r.percent > 0 ? Math.min(100, (r.percent / peak) * 100) : 0}%`,
                    ...(tint ? { backgroundColor: tint.color } : {}),
                  }} />
              </span>
            </Link>
          )
        })}
      </div>
    </>
  )

  if (embedded) return body
  return (
    <BentoCard span={span} title="标签分析" className="min-w-0"
      action={<SegmentedControl value={type} onChange={setInternalType} items={flows} />}>
      {body}
    </BentoCard>
  )
}
