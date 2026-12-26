import { BentoCard, MoneyText, SegmentedBar, StatTile } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { useInstallmentPlans, useLendings, useLiabilityOverview, type Tab } from "./api"

export function LiabilityHero({ tab }: { tab: Tab }) {
  const overviewQuery = useLiabilityOverview()
  const { data } = overviewQuery
  const plansQuery = useInstallmentPlans()
  const lendingsQuery = useLendings()
  const plans = tab === "plans"

  if (!data || (plans && !plansQuery.data)) {
    const failed = (!data && overviewQuery.isError) || (plans && !plansQuery.data && plansQuery.isError)
    const retry = () => {
      if (!data) void overviewQuery.refetch()
      if (plans && !plansQuery.data) void plansQuery.refetch()
    }
    return (
      <BentoCard span={12}>
        <div role="status" className="flex items-center justify-between gap-3">
          {failed ? "负债数据暂不可用" : "正在加载负债数据…"}
          {failed && <Button onClick={retry}>重试</Button>}
        </div>
      </BentoCard>
    )
  }

  if (plans && plansQuery.data) {
    const rows = plansQuery.data.items
    const totalCents = rows.reduce((sum, r) => sum + Math.max(0, r.total_cents), 0)
    const remainingCents = data.total_remaining_debt_cents
    const paidCents = Math.max(0, totalCents - remainingCents)
    const paidPct = totalCents > 0 ? Math.round((paidCents / totalCents) * 100) : 0

    return (
      <BentoCard span={12}>
        <div className="grid grid-cols-12 items-center gap-5 max-md:grid-cols-1 max-md:gap-3.5">
          <div className="col-span-4 flex flex-col gap-2 max-md:col-span-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold text-[var(--ink-secondary)]">剩余总负债</span>
              <Badge tone={data.active_plans_count ? "warn" : "neutral"}>
                进行中 {data.active_plans_count} 笔
              </Badge>
            </div>
            <MoneyText big value={remainingCents} />
          </div>

          <div className="col-span-8 flex flex-col gap-3 max-md:col-span-1">
            <div className="grid grid-cols-3 gap-2.5 max-sm:gap-1.5">
              <StatTile className="max-sm:px-2.5 max-sm:py-2" label="本月应还" dotColor="var(--warn)" value={<MoneyText value={data.monthly_due_cents} />} />
              <StatTile className="max-sm:px-2.5 max-sm:py-2" label="已还比例" dotColor="var(--accent)" value={`${paidPct}%`} hint={<MoneyText value={paidCents} />} />
              <StatTile className="max-sm:px-2.5 max-sm:py-2" label="分期总额" dotColor="var(--ink)" value={<MoneyText value={totalCents} />} />
            </div>
            {totalCents > 0 && (
              <SegmentedBar
                heightClass="h-2.5"
                segments={[
                  { key: "paid", label: "已还本金", value: paidCents, color: "var(--accent)" },
                  { key: "rem", label: "待还余额", value: remainingCents, color: "var(--ink)", opacity: 0.25 },
                ]}
              />
            )}
          </div>
        </div>
      </BentoCard>
    )
  }

  const receivable = data.receivable_cents
  const payable = data.payable_cents
  const net = receivable - payable
  const openCount = lendingsQuery.data?.items.filter((r) => r.remaining_cents > 0).length

  return (
    <BentoCard span={12}>
      <div className="grid grid-cols-12 items-center gap-5 max-md:grid-cols-1 max-md:gap-3.5">
        <div className="col-span-4 flex flex-col gap-2 max-md:col-span-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--ink-secondary)]">净债权</span>
            <Badge tone={net >= 0 ? "accent" : "warn"}>{net >= 0 ? "净应收" : "净应付"}</Badge>
          </div>
          <MoneyText big signed value={net} className={net > 0 ? "text-[var(--accent-ink)]" : undefined} />
        </div>

        <div className="col-span-8 flex flex-col gap-3 max-md:col-span-1">
          <div className="grid grid-cols-3 gap-2.5 max-sm:gap-1.5">
            <StatTile className="max-sm:px-2.5 max-sm:py-2" label="待收回（借出）" dotColor="var(--accent)" value={<MoneyText value={receivable} />} />
            <StatTile className="max-sm:px-2.5 max-sm:py-2" label="待归还（借入）" dotColor="var(--warn)" value={<MoneyText value={payable} />} />
            <StatTile className="max-sm:px-2.5 max-sm:py-2" label="未结清笔数" value={openCount === undefined ? "—" : `${openCount} 笔`}
              hint={lendingsQuery.isError && !lendingsQuery.data ? <Button onClick={() => void lendingsQuery.refetch()}>重试</Button> : undefined} />
          </div>
          {receivable + payable > 0 && (
            <SegmentedBar
              heightClass="h-2.5"
              segments={[
                { key: "rec", label: "应收", value: receivable, color: "var(--accent)" },
                { key: "pay", label: "应付", value: payable, color: "var(--warn)" },
              ]}
            />
          )}
        </div>
      </div>
    </BentoCard>
  )
}
