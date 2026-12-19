import { useState } from "react"
import { Plus } from "lucide-react"
import { monthISO } from "@/core"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, MonthPicker, useDelayedFlag } from "@/components/ui"
import { useBudgets, useExpenseCategories } from "./api"
import { BudgetModal, type BudgetEditTarget } from "./BudgetModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { BudgetAllocationCard, MonthlyBudgetCard } from "./MonthlyBudgetCard"

export function Budgets() {
  const [monthValue, setMonthValue] = useState(monthISO)
  const [target, setTarget] = useState<BudgetEditTarget | null>(null)
  const { data, isLoading } = useBudgets(monthValue)
  const expenseCategories = useExpenseCategories()
  const categoryItems = data?.categories ?? []
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

  return (
    <>
      <PageTopBar title="预算">
        <MonthPicker value={monthValue} onChange={setMonthValue} />
        <Button variant="primary" onClick={() => setTarget({ kind: "category" })}>
          <Plus size={15} />
          添加分类预算
        </Button>
      </PageTopBar>

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[360px]" />
      ) : (
        <BentoGrid>
          {data?.monthly && (
            <>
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
              <BudgetAllocationCard
                monthly={data.monthly}
                items={categoryItems}
                onAdd={() => setTarget({ kind: "category" })}
              />
            </>
          )}

          <CategoryBudgetGrid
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
