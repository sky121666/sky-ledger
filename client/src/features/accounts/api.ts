import { save, useApiQuery } from "@/core"
import type { Account, AccountLogsResponse, AccountType, AccountsResponse } from "@/types/api"

export interface AccountFormPayload {
  name: string
  type: AccountType
  icon: string
  credit_limit_cents: number
  note: string
  initial_balance_cents?: number
  is_archived?: boolean
  sort_order?: number
}

export interface AccountAdjustPayload {
  target_balance_cents: number
  occurred_on: string
  remark: string
}

export function isLiabilityType(type: AccountType): boolean {
  return type === "credit" || type === "loan"
}

export function useAccounts(includeArchived: boolean) {
  return useApiQuery<AccountsResponse>(`accounts?include_archived=${includeArchived}`)
}

export function useAccountLogs(accountId: number, page: number, pageSize = 20) {
  return useApiQuery<AccountLogsResponse>(
    accountId > 0 ? `accounts/logs?account_id=${accountId}&page=${page}&page_size=${pageSize}` : "",
  )
}

export function toAccountUpdatePayload(account: Account, patch: Partial<AccountFormPayload>): AccountFormPayload {
  return {
    name: patch.name ?? account.name,
    type: patch.type ?? account.type,
    icon: patch.icon ?? account.icon,
    credit_limit_cents: patch.credit_limit_cents ?? account.credit_limit_cents ?? 0,
    note: patch.note ?? account.note ?? "",
    is_archived: patch.is_archived ?? Boolean(account.is_archived),
    sort_order: patch.sort_order ?? account.sort_order ?? 0,
  }
}

export function createAccount(payload: AccountFormPayload, done?: () => void) {
  return save("accounts", payload, "POST", done)
}

export function updateAccount(id: number, payload: AccountFormPayload, done?: () => void) {
  return save(`accounts/${id}`, payload, "PUT", done)
}

export function adjustAccount(id: number, payload: AccountAdjustPayload, done?: () => void) {
  return save(`accounts/${id}/adjust`, payload, "POST", done)
}

export function deleteAccount(id: number, done?: () => void) {
  return save(`accounts/${id}`, undefined, "DELETE", done)
}
