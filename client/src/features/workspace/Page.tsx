import { useState } from "react"
import { Link } from "react-router-dom"
import { SlidersHorizontal, ChevronUp, ChevronDown } from "lucide-react"
import { useApp, useData, month, type Row } from "@/core"

import {
  PageTopBar,
  BentoGrid,
  BentoCard,
  MoneyText,
  BentoBudgetTrack,
  BentoAreaChart,
  Ranking,
  CleanListRow,
  TransactionRow,
  ResponsiveSheet,
} from "@/components/bento"
const titles: Record<string, string> = {
  monthly_flow: "本月结余",
  budget: "本月预算",
  spending: "支出去向",
  recent: "最近交易",
  net_worth: "净资产",
  accounts: "账户余额",
  inventory_alerts: "物品提醒",
  liabilities_due: "近期待还",
}
export function Layout() {
  const { prefs, update } = useApp(),
    [open, set] = useState(false),
    ids = prefs.bento_widgets
  function move(i: number, delta: number) {
    const next = ids.slice()
    next.splice(i + delta, 0, ...next.splice(i, 1))
    update({ bento_widgets: next })
  }
  return (
    <>
      <button onClick={() => set(true)}>
        <SlidersHorizontal />
        首页布局
      </button>
      {open && (
        <ResponsiveSheet title="首页布局" close={() => set(false)}>
          {[...ids, ...Object.keys(titles).filter((k) => !ids.includes(k))].map((k, i) => (
            <CleanListRow key={k} title={titles[k]}>
              {ids.includes(k) && (
                <>
                  <button aria-label="上移" disabled={!i} onClick={() => move(i, -1)}>
                    <ChevronUp />
                  </button>
                  <button aria-label="下移" disabled={i === ids.length - 1} onClick={() => move(i, 1)}>
                    <ChevronDown />
                  </button>
                </>
              )}
              <input
                aria-label={titles[k]}
                type="checkbox"
                checked={ids.includes(k)}
                onChange={(e) => update({ bento_widgets: e.target.checked ? [...ids, k] : ids.filter((x) => x !== k) })}
              />
            </CleanListRow>
          ))}
        </ResponsiveSheet>
      )}
    </>
  )
}
export function Workspace() {
  const { prefs } = useApp(),
    d = useData("widgets/bundle?month=" + month()),
    a = d.alerts || {}

  const cards: Row = {
    monthly_flow: (
      <>
        <div className="hero-split">
          <MoneyText big value={d.month_balance_cents} />
          {typeof d.savings_rate_bps === "number" && (
            <span className="pill-stat tabular-nums">{(d.savings_rate_bps / 100).toFixed(1)}%</span>
          )}
        </div>
        <div className="flow-pair">
          <span className="flow-item">
            <small>收入</small>
            <MoneyText value={d.month_income_cents} />
          </span>
          <span className="flow-item">
            <small>支出</small>
            <MoneyText value={d.month_expense_cents} />
          </span>
        </div>
        <BentoAreaChart rows={d.sparkline_7d} />
      </>
    ),
    budget: d.budget && (
      <>
        <BentoBudgetTrack data={d.budget} today={d.budget.month_progress_percent} />
        <div className="slot">
          每日可用 <MoneyText value={d.budget.daily_available_cents} /> · 剩余 {d.budget.days_remaining} 天
        </div>
      </>
    ),
    spending: <Ranking rows={d.top_categories} />,
    recent: d.recent_transactions?.length ? (
      d.recent_transactions.map((t: Row) => <TransactionRow key={t.id} data={t} />)
    ) : (
      <p>还没有交易</p>
    ),
    net_worth: (
      <>
        <MoneyText big value={d.net_worth?.net_assets_cents} />
        <p>
          资产 <MoneyText value={d.net_worth?.total_assets_cents} /> · 负债{" "}
          <MoneyText value={d.net_worth?.total_liabilities_cents} />
        </p>
      </>
    ),
    accounts: d.accounts_preview?.length ? (
      d.accounts_preview.map((r: Row) => (
        <CleanListRow key={r.id} title={r.name} icon={r.icon}>
          <MoneyText value={r.balance_cents} />
        </CleanListRow>
      ))
    ) : (
      <Link to="/accounts">添加账户</Link>
    ),
    inventory_alerts: (
      <Link to="/inventory">
        {a.expiring_soon_count} 临期 · {a.expired_count} 过期 · {a.restock_count} 待买
      </Link>
    ),
    liabilities_due: (
      <Link to="/liabilities">
        {a.upcoming_bills_count} 笔 · <MoneyText value={a.upcoming_bills_cents} />
      </Link>
    ),
  }
  const links: Row = { budget: "budgets", recent: "ledger", accounts: "accounts", spending: "analytics" }
  return (
    <>
      <PageTopBar title={month().replace("-", " 年 ") + " 月"}>
        <Layout />
      </PageTopBar>
      <BentoGrid>
        {d.month &&
          prefs.bento_widgets.map((k, i, list) => (
            <BentoCard
              key={k}
              title={titles[k]}
              action={links[k] && <Link to={"/" + links[k]}>查看全部</Link>}
              span={i % 2 === 0 && i === list.length - 1 ? 12 : [7, 5, 5, 7][i % 4]}
            >
              {cards[k]}
            </BentoCard>
          ))}
      </BentoGrid>
    </>
  )
}
