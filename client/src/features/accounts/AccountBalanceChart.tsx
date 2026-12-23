import { MoneyText, SmoothAreaChart } from "@/components/bento"
import { useApp } from "@/core"
import type { Account, AccountLog } from "@/types/api"
import { isLiabilityType, useAccountLogs } from "./api"

function closingBalances(logs: AccountLog[]) {
  const daily = new Map<string, AccountLog>()
  for (const log of logs) {
    const current = daily.get(log.occurred_on)
    if (!current || log.id > current.id) daily.set(log.occurred_on, log)
  }
  return [...daily.keys()].sort().map(date => ({
    date,
    balance_cents: daily.get(date)!.balance_after_cents,
    income_cents: 0,
    expense_cents: 0,
  }))
}

export function AccountBalanceChart({ account }: { account: Account }) {
  const { data, isPlaceholderData } = useAccountLogs(account.id, 1, 20)
  const hidden = useApp().prefs.hide_amounts
  if (!data || isPlaceholderData) return null
  const rows = closingBalances(data.items)
  if (rows.length < 2) {
    return <p className="mt-5 text-xs text-[var(--muted)]">记入多日流水后展示余额走势</p>
  }
  const liability = isLiabilityType(account.type)
  const delta = rows[rows.length - 1].balance_cents - rows[0].balance_cents
  return (
    <section className="mt-5 w-full">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[13.5px] font-semibold text-[var(--ink-secondary)]">{liability ? "欠款走势" : "余额走势"}</h3>
        <span className="rounded-full bg-[var(--slot)] px-2 py-1 text-xs tabular-nums">
          {hidden ? "••••" : <MoneyText value={delta} signed />}
        </span>
      </div>
      <SmoothAreaChart
        rows={rows}
        field="balance_cents"
        autoDomain
        height={156}
        color={liability ? "var(--warn)" : "var(--accent)"}
        seriesLabel={liability ? "欠款" : "余额"}
      />
    </section>
  )
}
