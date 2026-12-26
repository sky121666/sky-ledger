import { useState } from "react"
import { Navigate, useSearchParams } from "react-router-dom"
import { Plus, Sparkles } from "lucide-react"
import { monthISO, useApp } from "@/core"
import { PlanNotice } from "@/tools/ToolSlotView"
import { RelatedTools, ToolOverflowMenu } from "@/tools/Shortcuts"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, EmptyState, MonthPicker, useDelayedFlag } from "@/components/ui"
import { useBudgets, useExpenseCategories } from "./api"
import { BudgetAiPlanModal } from "./BudgetAiPlanModal"
import { BudgetModal, type BudgetEditTarget } from "./BudgetModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { MonthlyBudgetCard } from "./MonthlyBudgetCard"

const planningTools = ["goals", "recurring"] as const

function readMonth(sp: URLSearchParams): string {
  const v = sp.get("month") || ""
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : monthISO()
}

export function Budgets() {
  const [searchParams, setSearchParams] = useSearchParams()
  const monthValue = readMonth(searchParams)
  const tab = searchParams.get("tab")
  if (tab === "goals") return <Navigate replace to="/tools/goals" />
  if (tab === "subscriptions") return <Navigate replace to="/tools/recurring?tab=subscriptions" />

  return <BudgetPanel monthValue={monthValue} onMonthChange={(next) => {
    const qs = new URLSearchParams(searchParams)
    qs.set("month", next)
    setSearchParams(qs, { replace: true })
  }} />
}

function BudgetPanel({ monthValue, onMonthChange }: { monthValue: string; onMonthChange: (month: string) => void }) {
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const [target, setTarget] = useState<BudgetEditTarget | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  if (target && target.sourceMonth !== monthValue) setTarget(null)
  const setMonthValue = (next: string) => {
    setTarget(null)
    setAiOpen(false)
    onMonthChange(next)
  }
  const { data, error, isLoading, isError, isPlaceholderData, refetch } = useBudgets(monthValue)
  const expenseCategories = useExpenseCategories()
  const categoryItems = data?.categories ?? []
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

  const disabled = isPlaceholderData || !data
  const addCategory = () => {
    if (!disabled) setTarget({ kind: "category", sourceMonth: monthValue })
  }
  return (
    <>
      <PageTopBar title="预算">
        <MonthPicker value={monthValue} onChange={setMonthValue} className="max-sm:gap-1 max-sm:px-2" />
        {aiEnabled && (
          <Button variant="soft" aria-label="AI 规划" className="max-sm:px-2" disabled={disabled} onClick={() => setAiOpen(true)}>
            <Sparkles size={15} />
            <span className="max-sm:hidden">AI 规划</span>
          </Button>
        )}
        <Button variant="primary" aria-label="添加分类预算" className="max-sm:px-2" disabled={disabled} onClick={addCategory}>
          <Plus size={15} />
          <span><span className="max-sm:hidden">添加</span>分类预算</span>
        </Button>
        <ToolOverflowMenu items={planningTools} month={monthValue} />
      </PageTopBar>
      <PlanNotice />

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[560px]" />
      ) : !data && isError ? (
        <EmptyState
          kind="failed"
          title="预算数据暂不可用"
          description={error instanceof Error ? error.message : "请联网后重试"}
          action={<Button onClick={() => void refetch()}>重试</Button>}
        />
      ) : (
        <div inert={disabled} className="contents">
          <BentoGrid>
            {data?.monthly && (
              <MonthlyBudgetCard
                monthly={data.monthly}
                onEdit={() =>
                  !disabled && setTarget({
                    kind: "monthly", sourceMonth: monthValue,
                    id: data.monthly.id,
                    limit_cents: data.monthly.limit_cents ?? data.monthly.monthly_limit_cents,
                  })
                }
              />
            )}

            <CategoryBudgetGrid
              month={monthValue}
              items={categoryItems}
              onAdd={addCategory}
              onEdit={(item) =>
                !disabled && setTarget({
                  kind: "category", sourceMonth: monthValue,
                  id: item.id,
                  category_id: item.category_id,
                  category_name: item.category_name,
                  limit_cents: item.limit_cents,
                })
              }
            />
          </BentoGrid>
        </div>
      )}

      <RelatedTools title="相关规划" items={planningTools} month={monthValue} />
      {aiOpen && !disabled && (
        <BudgetAiPlanModal month={monthValue} onClose={() => setAiOpen(false)} />
      )}
      {target && !disabled && target.sourceMonth === monthValue && (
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
