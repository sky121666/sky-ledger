import { useQuery } from "@tanstack/react-query"
import { save } from "@/core"
import { api } from "@/platform/bridge"
import type { BudgetsResponse, Category, ListResponse } from "@/types/api"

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
