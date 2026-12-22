import { useMemo, useState } from "react"
import { Button, Field, Input, ResponsiveModal, Select } from "@/components/ui"
import { cn } from "@/lib/utils"
import { useSyncStatus } from "@/platform/syncQueue"
import type { Account, Category, Tag, Transaction } from "@/types/api"
import { batchUpdateTransactions, parseTags } from "./api"
import { transactionVersions, type BatchResult } from "./batchTransactions"

type StatsChoice = "keep" | "include" | "exclude"

export function BatchEditModal({
  items,
  accounts,
  expenseCats,
  incomeCats,
  tags,
  onClose,
  onDone,
}: {
  items: Transaction[]
  accounts: Account[]
  expenseCats: Category[]
  incomeCats: Category[]
  tags: Tag[]
  onClose: () => void
  onDone: (result: BatchResult) => void
}) {
  const { items: outbox } = useSyncStatus()
  const serverItems = useMemo(() => items.filter((t) =>
    t.id > 0 && !t._pending && !outbox.some((op) => op.transaction_id === t.id),
  ), [items, outbox])
  const skippedOffline = items.length - serverItems.length
  const types = new Set(serverItems.map((t) => t.type))
  const hasRefund = serverItems.some((t) => t.refund_of_id != null)
  const canEditCategory = types.size === 1 && !types.has("transfer") && !hasRefund
  const catOptions = useMemo(() => {
    if (!canEditCategory) return []
    const src = types.has("income") ? incomeCats : expenseCats
    return [
      { value: "__keep__", label: "不修改分类" },
      { value: "__clear__", label: "清空分类" },
      ...src.map((c) => ({ value: String(c.id), label: c.name })),
    ]
  }, [canEditCategory, expenseCats, incomeCats, types])

  const [accountVal, setAccountVal] = useState("__keep__")
  const [catVal, setCatVal] = useState("__keep__")
  const [addRaw, setAddRaw] = useState("")
  const [removeTags, setRemoveTags] = useState<string[]>([])
  const [statsChoice, setStatsChoice] = useState<StatsChoice>("keep")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const existingItemTags = useMemo(
    () => Array.from(new Set(serverItems.flatMap((t) => t.tags ?? []))).slice(0, 12),
    [serverItems],
  )
  const toggleRemoveTag = (tag: string) =>
    setRemoveTags((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]))

  const submit = async () => {
    const addTags = parseTags(addRaw)
    const hasAny =
      accountVal !== "__keep__" ||
      catVal !== "__keep__" ||
      addTags.length > 0 ||
      removeTags.length > 0 ||
      statsChoice !== "keep"
    if (!serverItems.length) return setError("没有可批量编辑的已同步交易")
    if (!hasAny) return setError("请至少选择一项要修改的内容")
    setError("")
    setSaving(true)
    const result = await batchUpdateTransactions(
      {
        ids: serverItems.map((t) => t.id),
        base_versions: transactionVersions(serverItems),
        ...(accountVal !== "__keep__" ? { account_id: Number(accountVal) } : {}),
        ...(canEditCategory && catVal === "__clear__" ? { clear_category: true } : {}),
        ...(canEditCategory && catVal !== "__keep__" && catVal !== "__clear__" ? { category_id: Number(catVal) } : {}),
        ...(addTags.length ? { add_tags: addTags } : {}),
        ...(removeTags.length ? { remove_tags: removeTags } : {}),
        ...(statsChoice !== "keep" ? { exclude_from_stats: statsChoice === "exclude" } : {}),
      },
    )
    setSaving(false)
    if (result) {
      const pending = items.filter((t) => !serverItems.includes(t))
        .map(({ id }) => ({ id, message: "这笔交易有待同步变更，请同步后重新选择" }))
      onDone({ ...result, conflicts: [...result.conflicts, ...pending] })
      onClose()
    }
  }

  return (
    <ResponsiveModal
      title={`批量编辑（${serverItems.length} 笔）`}
      onClose={() => { if (!saving) onClose() }}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="soft" disabled={saving} onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} disabled={!serverItems.length} onClick={() => void submit()}>
            应用修改
          </Button>
        </div>
      }
    >
      <div className="grid gap-3.5">
        {skippedOffline > 0 && (
          <p className="m-0 rounded-xl bg-[var(--warn-soft)] px-3 py-2 text-[12px] text-[var(--warn)]">
            已跳过 {skippedOffline} 笔待同步交易，请联网同步后再编辑。
          </p>
        )}
        <Field label="分类">
          {canEditCategory ? (
            <Select value={catVal} onValueChange={setCatVal} options={catOptions} ariaLabel="批量分类" />
          ) : (
            <p className="m-0 rounded-xl bg-[var(--slot)] px-3 py-2 text-[12.5px] text-[var(--muted)]">
              所选含不同交易类型、转账或退款记录，暂不支持同时改分类
            </p>
          )}
        </Field>
        <Field label="账户">
          <Select
            value={accountVal}
            onValueChange={setAccountVal}
            options={[{ value: "__keep__", label: "不修改账户" }, ...accounts.map((a) => ({ value: String(a.id), label: a.name }))]}
            ariaLabel="批量账户"
          />
        </Field>
        <Field label="追加标签">
          <Input value={addRaw} onChange={(e) => setAddRaw(e.target.value)} placeholder="多个用空格或逗号分隔，如：旅行 报销" />
          {tags.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {tags.slice(0, 8).map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => setAddRaw((prev) => Array.from(new Set([...parseTags(prev), tag.name])).join(" "))}
                  className="cursor-pointer rounded-full bg-[var(--slot)] px-2.5 py-0.5 text-[11.5px] text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  +{tag.name}
                </button>
              ))}
            </div>
          )}
        </Field>
        {existingItemTags.length > 0 && (
          <Field label="移除标签">
            <div className="flex flex-wrap gap-1.5">
              {existingItemTags.map((tag) => {
                const active = removeTags.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleRemoveTag(tag)}
                    className={cn(
                      "cursor-pointer rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors",
                      active ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--slot)] text-[var(--muted)] hover:text-[var(--ink)]",
                    )}
                  >
                    {active ? `移除 #${tag}` : `#${tag}`}
                  </button>
                )
              })}
            </div>
          </Field>
        )}
        <Field label="统计口径">
          <div className="grid grid-cols-3 gap-1.5">
            {([["keep", "不修改"], ["include", "计入收支"], ["exclude", "不计统计"]] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={statsChoice === v}
                onClick={() => setStatsChoice(v)}
                className={cn(
                  "h-9 cursor-pointer rounded-xl text-[12.5px] font-medium transition-colors",
                  statsChoice === v ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] ring-1 ring-[var(--accent)]/35" : "bg-[var(--slot)] text-[var(--muted)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </Field>
        {error && <p role="alert" className="m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">{error}</p>}
      </div>
    </ResponsiveModal>
  )
}
