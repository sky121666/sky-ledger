import { useQuery } from "@tanstack/react-query"
import { run, save } from "@/core"
import { api } from "@/platform/bridge"
import type { BudgetsResponse, Category, ListResponse } from "@/types/api"

export type BudgetStrategy = "strict" | "balanced" | "relaxed"

export interface BudgetPlanCategory {
  category_id: number
  category_name: string
  category_icon: string
  avg_spent_cents: number
  limit_cents: number
  reason: string
}

export interface BudgetPlanResponse {
  source: "ai" | "local"
  month: string
  strategy: BudgetStrategy
  monthly_limit_cents: number
  summary: string
  months_analyzed: number
  categories: BudgetPlanCategory[]
  message?: string
}

export function requestBudgetPlan(monthValue: string, strategy: BudgetStrategy) {
  return api("ai/budget-plan", "POST", { month: monthValue, strategy }) as Promise<BudgetPlanResponse>
}

export function applyBudgetPlan(
  monthValue: string,
  monthlyLimitCents: number,
  categories: Array<{ category_id: number; limit_cents: number }>,
  done?: () => void,
) {
  return run(
    async () => {
      if (monthlyLimitCents > 0) {
        await api("budgets/monthly", "PUT", { month: monthValue, limit_cents: monthlyLimitCents })
      }
      for (const item of categories) {
        if (item.limit_cents > 0) {
          await api("budgets/categories", "PUT", {
            month: monthValue,
            category_id: item.category_id,
            limit_cents: item.limit_cents,
          })
        }
      }
    },
    done,
    "budgets",
  )
}

export function useBudgets(monthValue: string) {
  const path = `budgets?month=${encodeURIComponent(monthValue)}`
  return useQuery<BudgetsResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<BudgetsResponse>,
    placeholderData: (prev) => prev,
  })
}

export function useExpenseCategories(): Category[] {
  const path = "categories?type=expense"
  const query = useQuery<ListResponse<Category>>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<ListResponse<Category>>,
    placeholderData: (prev) => prev,
  })
  return query.data?.items ?? []
}

export function saveMonthlyBudget(monthValue: string, limitCents: number, done?: () => void) {
  return save("budgets/monthly", { month: monthValue, limit_cents: limitCents }, "PUT", done)
}

export function saveCategoryBudget(
  monthValue: string,
  categoryId: number,
  limitCents: number,
  done?: () => void,
) {
  return save(
    "budgets/categories",
    { month: monthValue, category_id: categoryId, limit_cents: limitCents },
    "PUT",
    done,
  )
}

export function deleteBudget(id: number, done?: () => void) {
  return save(`budgets/${id}`, undefined, "DELETE", done)
}
