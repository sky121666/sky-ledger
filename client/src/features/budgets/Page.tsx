import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { useIsMobile } from "@/lib/useScrollFold"
import { monthISO } from "@/core"
import { EmbeddedPlanPanel, PlanNotice } from "@/tools/ToolContent"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, MonthPicker, SegmentedControl, useDelayedFlag } from "@/components/ui"
import { useBudgets, useExpenseCategories } from "./api"
import { BudgetModal, type BudgetEditTarget } from "./BudgetModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { MonthlyBudgetCard } from "./MonthlyBudgetCard"

const tabs = { budget: "本月预算", goals: "储蓄目标", subscriptions: "订阅周期", rollover: "预算结转" }

function readMonth(sp: URLSearchParams): string {
  const v = sp.get("month") || ""
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : monthISO()
}

export function Budgets() {
  const isMobile = useIsMobile()
  const [searchParams, setSearchParams] = useSearchParams()
  const monthValue = readMonth(searchParams)
  const [target, setTarget] = useState<BudgetEditTarget | null>(null)
  const requested = searchParams.get("tab")
  const tab = requested === "goals" || requested === "subscriptions" || requested === "rollover" ? requested : "budget"

  const setTab = (next: keyof typeof tabs) => {
    const qs = new URLSearchParams(searchParams)
    if (next === "budget") qs.delete("tab")
    else qs.set("tab", next)
    setTarget(null)
    setSearchParams(qs, { replace: true })
  }

  const setMonthValue = (next: string) => {
    const qs = new URLSearchParams(searchParams)
    qs.set("month", next)
    setSearchParams(qs, { replace: true })
  }

  return (
    <>
      <PageTopBar title="预算">
        {!isMobile && <SegmentedControl<keyof typeof tabs> items={tabs} value={tab} onChange={setTab} />}
        {tab === "budget" && (
          <>
            <MonthPicker value={monthValue} onChange={setMonthValue} />
            <Button variant="primary" onClick={() => setTarget({ kind: "category" })}>
              <Plus size={15} />
              添加分类预算
            </Button>
          </>
        )}
      </PageTopBar>
      {isMobile && (
        <div className="mb-3.5">
          <SegmentedControl<keyof typeof tabs> items={tabs} value={tab} onChange={setTab}
            className="flex w-full [&>button]:flex-1 [&>button]:px-1.5 [&>button]:text-[12.5px]" />
        </div>
      )}
      {tab === "budget" ? (
        <BudgetPanel monthValue={monthValue} target={target} setTarget={setTarget} />
      ) : <EmbeddedPlanPanel />}
    </>
  )
}

function BudgetPanel({ monthValue, target, setTarget }: {
  monthValue: string
  target: BudgetEditTarget | null
  setTarget: (target: BudgetEditTarget | null) => void
}) {
  const { data, isLoading } = useBudgets(monthValue)
  const expenseCategories = useExpenseCategories()
  const categoryItems = data?.categories ?? []
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

  return (
    <>
      <PlanNotice />

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[360px]" />
      ) : (
        <BentoGrid>
          {data?.monthly && (
            <MonthlyBudgetCard
              monthly={data.monthly}
              onEdit={() =>
                setTarget({
                  kind: "monthly",
                  id: data.monthly.id,
                  limit_cents: data.monthly.limit_cents ?? data.monthly.monthly_limit_cents,
                })
              }
            />
          )}

          <CategoryBudgetGrid
            month={monthValue}
            items={categoryItems}
            onAdd={() => setTarget({ kind: "category" })}
            onEdit={(item) =>
              setTarget({
                kind: "category",
                id: item.id,
                category_id: item.category_id,
                category_name: item.category_name,
                limit_cents: item.limit_cents,
              })
            }
          />
        </BentoGrid>
      )}

      {target && (
        <BudgetModal
          key={`${target.kind}-${target.kind === "category" ? (target.category_id ?? "new") : "monthly"}-${monthValue}`}
          target={target}
          month={monthValue}
          categories={expenseCategories}
          existingCategoryIds={categoryItems.map((item) => item.category_id)}
          onClose={() => setTarget(null)}
        />
      )}
    </>
  )
}
