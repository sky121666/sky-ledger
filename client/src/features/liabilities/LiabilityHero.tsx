import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import { useApiData } from "@/core"
import type { LiabilitiesOverview } from "@/types/api"
import type { Tab } from "./api"
export function LiabilityHero({ tab }: { tab: Tab }) {
  const data = useApiData<LiabilitiesOverview>("liabilities/overview")
  const plans = tab === "plans"
  return (
    <BentoCard span={12} title={plans ? "剩余负债" : "应收"}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <MoneyText big value={plans ? data?.total_remaining_debt_cents : data?.receivable_cents} />
        <div className="flex flex-wrap gap-2">
          <Badge tone="accent">
            {plans ? "本月待还" : "应付"}
            <MoneyText value={plans ? data?.monthly_due_cents : data?.payable_cents} />
          </Badge>
          {plans && <Badge>进行中 {data?.active_plans_count ?? "—"}</Badge>}
        </div>
      </div>
    </BentoCard>
  )
}
