import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Ellipsis, Plus } from "lucide-react"
import { useIsMobile } from "@/lib/useScrollFold"
import { monthISO } from "@/core"
import { EmbeddedPlanPanel, PlanNotice } from "@/tools/ToolSlotView"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
  MonthPicker, SegmentedControl, useDelayedFlag,
} from "@/components/ui"
import { useBudgets, useExpenseCategories } from "./api"
import { BudgetModal, type BudgetEditTarget } from "./BudgetModal"
import { CategoryBudgetGrid } from "./CategoryBudgetGrid"
import { MonthlyBudgetCard } from "./MonthlyBudgetCard"

const tabs = { budget: "本月预算", goals: "储蓄目标", subscriptions: "订阅周期" }

function readTab(value: string | null) {
  return value === "goals" || value === "subscriptions" || value === "rollover" ? value : "budget"
}

function readMonth(sp: URLSearchParams): string {
  const v = sp.get("month") || ""
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : monthISO()
}

export function Budgets() {
  const isMobile = useIsMobile()
  const [searchParams, setSearchParams] = useSearchParams()
  const monthValue = readMonth(searchParams)
  const [target, setTarget] = useState<BudgetEditTarget | null>(null)
  const tab = readTab(searchParams.get("tab"))

  const setTab = (next: keyof typeof tabs | "rollover") => {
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

  const tabControls = (
    <SegmentedControl<string> items={tabs} value={tab} onChange={(value) => setTab(readTab(value))}
      className={isMobile ? "flex w-full [&>button]:flex-1 [&>button]:px-1.5 [&>button]:text-[12.5px]" : undefined} />
  )

  return (
    <>
      <PageTopBar title="预算">
        {!isMobile && tabControls}
        {tab === "budget" && (
          <>
            <MonthPicker value={monthValue} onChange={setMonthValue} className="max-sm:gap-1 max-sm:px-2" />
            <Button variant="primary" aria-label="添加分类预算" className="max-sm:px-2" onClick={() => setTarget({ kind: "category" })}>
              <Plus size={15} />
              <span><span className="max-sm:hidden">添加</span>分类预算</span>
            </Button>
          </>
        )}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant={tab === "rollover" ? "accent" : "soft"} size="sm" className="h-9 w-9 rounded-[var(--radius-slot)] p-0 max-md:size-10"
              aria-label="更多预算操作" title="更多预算操作">
              <Ellipsis size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="max-md:min-h-11" onSelect={() => setTab("rollover")}>预算结转</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PageTopBar>
      {isMobile && <div className="mb-3.5">{tabControls}</div>}
      {tab === "rollover" && (
        <div className="mb-3 flex items-center justify-between gap-2 text-sm text-[var(--muted)]">
          当前视图：预算结转
          <Button variant="ghost" size="sm" onClick={() => setTab("budget")}>返回本月预算</Button>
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
        <div className="min-h-[560px]" />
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
