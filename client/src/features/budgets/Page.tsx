import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { monthISO } from "@/core"
import { ToolShortcuts } from "@/tools/Shortcuts"
import { PlanNotice } from "@/tools/ToolContent"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, MonthPicker, useDelayedFlag } from "@/components/ui"
import { useBudgets, useExpenseCategories } from "./api"
import { BudgetModal, type BudgetEditTarget } from "./BudgetModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { MonthlyBudgetCard } from "./MonthlyBudgetCard"

function readMonth(sp: URLSearchParams): string {
  const v = sp.get("month") || ""
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : monthISO()
}

export function Budgets() {
  const [searchParams, setSearchParams] = useSearchParams()
  const monthValue = readMonth(searchParams)
  const [target, setTarget] = useState<BudgetEditTarget | null>(null)
  const { data, isLoading } = useBudgets(monthValue)
  const expenseCategories = useExpenseCategories()
  const categoryItems = data?.categories ?? []
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

  const setMonthValue = (next: string) => {
    const qs = new URLSearchParams(searchParams)
    qs.set("month", next)
    setSearchParams(qs, { replace: true })
  }

  return (
    <>
      <PageTopBar title="预算">
        <ToolShortcuts items={["plans"]} month={monthValue} />
        <MonthPicker value={monthValue} onChange={setMonthValue} />
        <Button variant="primary" onClick={() => setTarget({ kind: "category" })}>
          <Plus size={15} />
          添加分类预算
        </Button>
      </PageTopBar>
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
