import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { Trash2 } from "lucide-react"
import { decimal, evalMoneyCents, formatMoney, hasArithmeticOp } from "@/core"
import type { Category } from "@/types/api"
import { Button, Field, Input, ResponsiveModal, Select, useConfirm } from "@/components/ui"
import { deleteBudget, saveCategoryBudget, saveMonthlyBudget } from "./api"

export type BudgetEditTarget =
  | { kind: "monthly"; sourceMonth: string; id?: number; limit_cents?: number }
  | { kind: "category"; sourceMonth: string; id?: number; category_id?: number; category_name?: string; limit_cents?: number }

function parsePreview(raw: string): string | undefined {
  if (!hasArithmeticOp(raw)) return undefined
  try {
    return `= ${formatMoney(evalMoneyCents(raw))}`
  } catch {
    return undefined
  }
}

export function BudgetModal({
  target,
  month,
  categories,
  existingCategoryIds,
  onClose,
}: {
  target: BudgetEditTarget
  month: string
  categories: Category[]
  existingCategoryIds: number[]
  onClose: () => void
}) {
  const confirm = useConfirm()
  const isCategory = target.kind === "category"
  const isNewCategory = isCategory && !target.category_id
  const available = isNewCategory ? categories.filter((c) => !existingCategoryIds.includes(c.id)) : categories
  const firstAvailable = String(available[0]?.id ?? "")
  const [categoryId, setCategoryId] = useState(() => isCategory && target.category_id ? String(target.category_id) : firstAvailable)
  useEffect(() => {
    if (isNewCategory && !categoryId && firstAvailable) setCategoryId(firstAvailable)
  }, [categoryId, firstAvailable, isNewCategory])
  const currentMonth = useRef<string | null>(month)
  useLayoutEffect(() => {
    currentMonth.current = month
    return () => { currentMonth.current = null }
  }, [month])
  const [limitRaw, setLimitRaw] = useState(() =>
    typeof target.limit_cents === "number" && target.limit_cents > 0 ? decimal(target.limit_cents) : "",
  )
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const categoryOptions = available.map((c) => ({ value: String(c.id), label: c.name }))
  const preview = parsePreview(limitRaw)
  const title = isCategory
    ? target.category_name
      ? `${target.category_name}预算`
      : "添加分类预算"
    : "设置本月预算"
  const canDelete = typeof target.id === "number" && target.id > 0

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || target.sourceMonth !== month) return
    let limitCents = 0
    try {
      limitCents = evalMoneyCents(limitRaw || "0")
      if (limitCents < 0) throw Error("预算金额不能为负数")
    } catch (err) {
      setError(err instanceof Error ? err.message : "金额格式无效")
      return
    }
    if (isCategory) {
      const catId = Number(categoryId)
      if (!Number.isInteger(catId) || catId <= 0 || (isNewCategory && !available.some((c) => c.id === catId))) {
        setError("请选择支出分类")
        return
      }
      setError("")
      setBusy(true)
      await saveCategoryBudget(month, catId, limitCents, onClose)
      setBusy(false)
      return
    }
    setError("")
    setBusy(true)
    await saveMonthlyBudget(month, limitCents, onClose)
    setBusy(false)
  }

  const handleDelete = async () => {
    if (busy || target.sourceMonth !== month || !canDelete || !target.id) return
    const ok = await confirm({
      title: `删除${title}`,
      description: `${month} 的这项预算将被移除。`,
      confirmLabel: "删除",
      destructive: true,
    })
    if (!ok || currentMonth.current !== target.sourceMonth) return
    setBusy(true)
    await deleteBudget(target.id, onClose)
    setBusy(false)
  }

  const formId = useId()

  return (
    <ResponsiveModal
      title={title}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2">
          <div>
            {canDelete && (
              <Button variant="danger" size="sm" disabled={busy || target.sourceMonth !== month} onClick={handleDelete}>
                <Trash2 size={14} />
                删除预算
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="soft" onClick={onClose}>
              取消
            </Button>
            <Button
              form={formId} type="submit"
              variant="primary"
              loading={busy}
              disabled={target.sourceMonth !== month || (isNewCategory && !categoryOptions.some((c) => c.value === categoryId))}
            >
              保存
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} className="grid gap-3.5" onSubmit={handleSubmit}>
        {isNewCategory && (
          <Field label="支出分类">
            {categoryOptions.length > 0 ? (
              <Select
                value={categoryId}
                onValueChange={setCategoryId}
                options={categoryOptions}
                placeholder="选择支出分类"
                ariaLabel="支出分类"
              />
            ) : (
              <p className="m-0 py-2 text-[13px] text-[var(--muted)]">{categories.length ? "所有支出分类已设置预算，可直接点击对应卡片编辑" : "暂无支出分类"}</p>
            )}
          </Field>
        )}

        <Field label="预算金额">
          <Input
            value={limitRaw}
            onChange={(e) => setLimitRaw(e.target.value)}
            inputMode="decimal"
            placeholder="0.00"
          />
          {preview && (
            <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">
              {preview}
            </span>
          )}
        </Field>

        {error && <p className="m-0 text-[12.5px] font-medium text-[var(--danger)]">{error}</p>}
      </form>
    </ResponsiveModal>
  )
}
