import { useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Badge, Button, ResponsiveModal, SegmentedControl } from "@/components/ui"
import { formatMoney } from "@/lib/utils"

const views = { entries: "收支明细", balances: "账户余额", budget: "月度预算" }
const limit_cents = 500000

// Twelve complete calendar months, entirely in memory. All three views are
// derived from the same signed movements so the balances agree across months.
function sampleYear() {
  const today = new Date()
  const balances = { 工资卡: 800000, 零钱: 300000 }
  return Array.from({ length: 12 }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth() - 12 + i, 1)
    const month = `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`
    const rows = [
      { day: 26, name: "晚餐", account: "零钱", delta_cents: -6850 - i * 120 },
      { day: 21, name: "超市采购", account: "工资卡", delta_cents: -18540 - i * 355 },
      { day: 16, name: "公交充值", account: "零钱", delta_cents: -10000 },
      { day: 12, name: "手冲咖啡", account: "零钱", delta_cents: -1850 },
      { day: 8, name: "房租", account: "工资卡", delta_cents: -320000 },
      { day: 5, name: "工资", account: "工资卡", delta_cents: 850000 + (i % 3) * 20000 },
    ] as const
    let income_cents = 0
    let expense_cents = 0
    for (const row of rows) {
      balances[row.account] += row.delta_cents
      if (row.delta_cents > 0) income_cents += row.delta_cents
      else expense_cents -= row.delta_cents
    }
    return { month, rows, income_cents, expense_cents, balances: { ...balances } }
  })
}

export function DemoLedger({ onClose }: { onClose: () => void }) {
  const [months] = useState(sampleYear)
  const [index, setIndex] = useState(months.length - 1)
  const [view, setView] = useState<keyof typeof views>("entries")
  const { month, rows, balances, income_cents, expense_cents } = months[index]
  return (
    <ResponsiveModal title="示例账本" onClose={onClose} footer={
      <Button variant="primary" className="w-full" onClick={onClose}>退出示例账本</Button>
    }>
      <div className="grid min-w-0 gap-3 text-[13px] tabular-nums">
        <div className="flex items-center gap-2 text-[var(--muted)]">
          <Badge tone="accent">本地只读</Badge>
          <span>这里的模拟数据不会写入你的账本。</span>
        </div>
        <div className="flex items-center justify-between">
          <Button size="icon" variant="icon" aria-label="上个月" disabled={!index} onClick={() => setIndex(index - 1)}>
            <ChevronLeft size={17} />
          </Button>
          <strong aria-live="polite">{month}</strong>
          <Button size="icon" variant="icon" aria-label="下个月" disabled={index === months.length - 1} onClick={() => setIndex(index + 1)}>
            <ChevronRight size={17} />
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-[var(--slot)] p-3">
          <div>收入<strong className="block text-base text-[var(--income)]">{formatMoney(income_cents)}</strong></div>
          <div>支出<strong className="block text-base">{formatMoney(expense_cents)}</strong></div>
        </div>
        <SegmentedControl value={view} onChange={setView} items={views} className="justify-self-start" />
        {view === "entries" && (
          <ul className="m-0 list-none p-0">
            {rows.map((row) => (
              <li key={row.day} className="flex items-center gap-3 border-b border-[var(--edge)] py-2.5 last:border-0">
                <span className="w-8 text-[var(--muted)]">{row.day} 日</span>
                <span className="flex-1">{row.name} <span className="text-xs text-[var(--muted)]">{row.account}</span></span>
                <span className={row.delta_cents > 0 ? "text-[var(--income)]" : undefined}>
                  {row.delta_cents > 0 && "+"}{formatMoney(row.delta_cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {view === "balances" && (
          <dl className="m-0 grid gap-3 py-2">
            {Object.entries(balances).map(([name, amount]) => (
              <div key={name} className="flex justify-between"><dt>{name}</dt><dd>{formatMoney(amount)}</dd></div>
            ))}
            <div className="flex justify-between border-t border-[var(--edge)] pt-3 font-semibold">
              <dt>月末合计</dt><dd>{formatMoney(balances.工资卡 + balances.零钱)}</dd>
            </div>
          </dl>
        )}
        {view === "budget" && (
          <div className="grid gap-2 py-2">
            <strong>剩余预算 {formatMoney(limit_cents - expense_cents)}</strong>
            <progress aria-label="预算使用情况" className="h-2 w-full accent-[var(--accent)]" value={expense_cents} max={limit_cents} />
            <span className="text-[var(--muted)]">已用 {formatMoney(expense_cents)} / {formatMoney(limit_cents)}</span>
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
