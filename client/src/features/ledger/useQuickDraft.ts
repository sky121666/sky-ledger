import { useEffect, useMemo, useRef, useState } from "react"
import { decimal, makeIdempotencyKey, todayISO } from "@/core"
import { useCategorySuggestion } from "@/features/rules"
import type { QuickEntryDraft, RecurringItem, TemplateItem, Transaction, TxType } from "@/types/api"
import { useLedgerRefs } from "./api"
import { withArchivedAccounts } from "./QuickEntryRefundBanner"

export type InitialQuick = Partial<Transaction & { name: string; frequency: RecurringItem["frequency"]; refund_source: Transaction }>

function newDraft(initial: InitialQuick, first: boolean) {
  const refund = Boolean(initial.refund_source || initial.refund_of_id)
  return {
    first,
    idempotencyKey: makeIdempotencyKey(),
    name: initial.name || "",
    frequency: initial.frequency ?? "monthly",
    type: refund ? "income" as const : initial.type ?? "expense",
    amountRaw: initial.amount_cents && initial.amount_cents > 0 ? decimal(initial.amount_cents) : "",
    accountId: initial.account_id ?? null,
    toAccountId: initial.to_account_id ?? null,
    categoryId: refund ? null : initial.category_id ?? null,
    categoryChosen: first && initial.category_id != null,
    accountChosen: false,
    aiSnapshot: null as { categoryId: number | null; accountId: number | null; type: TxType } | null,
    tags: initial.tags ?? [],
    occurredOn: initial.occurred_on || todayISO(),
    remark: initial.remark ?? "",
    excludeFromStats: Boolean(initial.exclude_from_stats),
  }
}

function mergeAiTags(existing: string[], incoming?: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of [...existing, ...(incoming ?? [])]) {
    const tag = raw.trim()
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    out.push(tag)
  }
  return out
}

export function useQuickDraft(seed: InitialQuick, transaction = true) {
  // 草稿和提交版本一起保留，只有用户明确放弃修改才允许同时换新。
  const [initial, setInitial] = useState(seed)
  const { accounts: raw, expenseCats, incomeCats, tags: existingTags } = useLedgerRefs()
  const accounts = useMemo(
    () => withArchivedAccounts(raw, initial.account_id, initial.account_name, initial.to_account_id, initial.to_account_name),
    [raw, initial.account_id, initial.account_name, initial.to_account_id, initial.to_account_name],
  )
  const [draft, setDraft] = useState(() => newDraft(initial, true))
  const selections = useRef<Partial<Record<TxType, { categoryId: number | null; toAccountId: number | null }>>>({})
  const [formError, setFormError] = useState("")
  const isRefund = Boolean(initial.refund_source || initial.refund_of_id)
  const { type } = draft
  const categories = type === "income" ? incomeCats : expenseCats
  const accountId = draft.accountId ?? accounts[0]?.id ?? null
  const toAccountId = type !== "transfer" ? null : draft.toAccountId && draft.toAccountId !== accountId
    ? draft.toAccountId : accounts.find((item) => item.id !== accountId)?.id ?? null
  // 编辑中的 null 表示原交易未分类，选择默认项会在仅改备注时改变报表。
  const fallbackId = type === "transfer" || isRefund ? null
    : draft.categoryId ?? (initial.id ? null : categories[0]?.id ?? null)
  const useRules = transaction && !initial.id && !isRefund && type !== "transfer" && !draft.categoryChosen && !!draft.remark.trim()
  const match = useCategorySuggestion(useRules, type, draft.remark.trim(), !draft.first || draft.remark !== initial.remark)
  const suggestion = match && categories.some((cat) => cat.id === match.category_id) ? match : undefined
  const categoryId = suggestion?.category_id ?? fallbackId

  // 首次取得列表后固定默认选择，后台刷新顺序变化不应改变正在录入的草稿。
  useEffect(() => {
    if (draft.accountId === accountId && draft.toAccountId === toAccountId && draft.categoryId === fallbackId) return
    setDraft((current) => ({ ...current, accountId, toAccountId, categoryId: fallbackId }))
  }, [accountId, toAccountId, fallbackId, draft.accountId, draft.toAccountId, draft.categoryId])

  function update(patch: Partial<typeof draft>) {
    setFormError("")
    setDraft((current) => ({ ...current, ...patch }))
  }
  function changeType(next: TxType) {
    if (isRefund || type === next) return
    selections.current[type] = { categoryId, toAccountId }
    const saved = selections.current[next]
    const options = next === "income" ? incomeCats : expenseCats
    const category = next !== "transfer" && saved && options.some((c) => c.id === saved.categoryId) ? saved.categoryId : null
    const destination = next === "transfer" && saved && saved.toAccountId !== accountId &&
      accounts.some((a) => a.id === saved.toAccountId) ? saved.toAccountId : null
    update({ type: next, categoryId: category, categoryChosen: category != null, toAccountId: destination })
  }
  function applyAI(result: QuickEntryDraft) {
    const keepChosen = draft.categoryChosen && type === result.type
    const targetCats = result.type === "income" ? incomeCats : result.type === "expense" ? expenseCats : []
    const matchedById = result.suggested_category_id && result.suggested_category_id > 0
      ? targetCats.find((c) => c.id === result.suggested_category_id)
      : undefined
    const suggestedName = result.suggested_category_name?.trim() ?? ""
    const matchedByName = !matchedById && suggestedName
      ? targetCats.find((c) => c.name.trim().toLowerCase() === suggestedName.toLowerCase())
      : undefined
    const resolvedCategoryId = matchedById?.id ?? matchedByName?.id ?? null
    const nextAccountId = result.suggested_account_id ?? accountId
    const nextCategoryId = keepChosen ? fallbackId : resolvedCategoryId ?? (type === result.type ? fallbackId : null)
    update({
      type: result.type, amountRaw: decimal(result.amount_cents),
      occurredOn: result.occurred_on, remark: result.remark,
      tags: mergeAiTags(draft.tags, result.suggested_tags),
      accountId: nextAccountId,
      accountChosen: false,
      categoryChosen: keepChosen,
      categoryId: nextCategoryId,
      toAccountId: result.type === "transfer" ? toAccountId : null,
      aiSnapshot: { categoryId: nextCategoryId, accountId: nextAccountId, type: result.type },
    })
  }
  function applyTemplate(item: TemplateItem) {
    const ids = [item.account_id, item.to_account_id].filter(Boolean)
    if (ids.some((id) => !accounts.some((a) => a.id === id && !a.is_archived))) {
      setFormError("模板账户不可用，请在明细中检查模板")
      return
    }
    update({
      type: item.type, amountRaw: decimal(item.amount_cents), accountId: item.account_id,
      toAccountId: item.to_account_id ?? null, categoryId: item.category_id ?? null,
      categoryChosen: item.category_id != null, accountChosen: false, aiSnapshot: null,
      remark: item.remark ?? "", tags: item.tags ?? [],
    })
  }
  function startNext(keepDate = Boolean(initial.occurred_on)) {
    selections.current = {}
    setDraft(newDraft({
      type, account_id: accountId ?? undefined, to_account_id: toAccountId, category_id: categoryId,
      occurred_on: keepDate ? draft.occurredOn : undefined,
    }, false))
  }
  function loadTransaction(next: Transaction) {
    selections.current = {}
    setInitial(next)
    setDraft(newDraft(next, true))
    setFormError("")
  }
  function syncTransactionVersion(next: Transaction) {
    setInitial((current) => current.id === next.id
      ? { ...current, updated_at: next.updated_at, file_count: next.file_count }
      : current)
  }
  return {
    ...draft, initial, loadTransaction, syncTransactionVersion, isRefund, accounts, categories, expenseCats, incomeCats, existingTags, accountId, toAccountId, categoryId, useRules, suggestion,
    update, changeType, applyAI, applyTemplate, startNext, formError, setFormError,
  }
}
