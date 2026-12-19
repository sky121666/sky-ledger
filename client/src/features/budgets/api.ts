import { save, useApiList, useApiQuery } from "@/core"
import type { BudgetsResponse, Category } from "@/types/api"

export function useBudgets(monthValue: string) {
  return useApiQuery<BudgetsResponse>(`budgets?month=${encodeURIComponent(monthValue)}`)
}

export function useExpenseCategories(): Category[] {
  return useApiList<Category>("categories?type=expense")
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
