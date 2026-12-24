import { useState } from "react"
import { X } from "lucide-react"
import { Link, useInRouterContext } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { Badge, Button, buttonVariants, Card } from "@/components/ui"
import { cn } from "@/lib/utils"
import { useApp } from "@/core"
import type { QuickAskResult } from "./types"

const reportClass = cn(buttonVariants({ variant: "ghost", size: "sm" }), "no-underline text-[var(--ink-secondary)] hover:text-[var(--ink)]")

interface Props {
  question: string
  result?: QuickAskResult
  error?: string
  onRetry: () => void
  onDeep: () => void
  onClose: () => void
}

export function AiQuickAnswerCard({ question, result, error, onRetry, onDeep, onClose }: Props) {
  const hidden = useApp().prefs.hide_amounts
  const routed = useInRouterContext()
  const [expanded, setExpanded] = useState(false)
  const items = Array.isArray(result?.answer.items) ? result.answer.items.slice(0, 5) : []
  return (
    <Card aria-label="AI 查账结果" className="mb-3 rounded-[var(--radius-card)] px-3.5 py-3">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{hidden ? "AI 查账" : question}</h2>
        {result?.source === "ai" && <Badge tone="accent">AI 解析</Badge>}
        <Button size="icon-sm" variant="ghost" aria-label="关闭查账结果" onClick={onClose}>
          <X size={15} strokeWidth={1.75} />
        </Button>
      </div>
      <div aria-live="polite" className="text-[13px]">
        {error ? (
          <div className="flex items-center gap-2">
            {hidden ? "查账失败" : error}
            <Button variant="ghost" size="sm" onClick={onRetry}>重试</Button>
          </div>
        ) : !result ? "正在查账…" : (
          <>
            <div className="text-xs tabular-nums text-[var(--muted)]">{result.intent.start_on} ~ {result.intent.end_on}</div>
            <div className="flex flex-wrap items-baseline gap-2 py-1">
              {{ expense: "支出", income: "收入", balance: "结余" }[result.intent.metric]}
              <MoneyText value={result.answer.amount_cents} className="text-[18px] font-semibold" />
              <span className="text-[var(--muted)]">共 {result.answer.tx_count} 笔</span>
            </div>
            <div className="-ml-2 flex flex-wrap items-center gap-1 pt-0.5">
              {items.length > 0 && (
                <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                  {expanded ? "收起明细" : `展开 ${items.length} 条命中明细`}
                </Button>
              )}
              {result.source === "local" && <Button size="sm" variant="ghost" onClick={onDeep}>AI 深度重算</Button>}
              {routed ? <Link className={reportClass} to="/tools/insights">完整月报</Link> : <a className={reportClass} href="#/tools/insights">完整月报</a>}
            </div>
            {expanded && items.map(row => (
              <div key={row.id} className="flex items-center justify-between gap-2 border-t border-[var(--edge)] py-2">
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--ink)]">{hidden ? "已隐藏备注" : row.remark || "无备注"}</div>
                  <div className="flex items-center gap-2 text-xs tabular-nums text-[var(--muted)]">
                    <span className="shrink-0">{row.occurred_on}</span>
                    <span className="truncate">{row.account_name}</span>
                  </div>
                </div>
                <MoneyText value={row.amount_cents} className="shrink-0" />
              </div>
            ))}
          </>
        )}
      </div>
    </Card>
  )
}
