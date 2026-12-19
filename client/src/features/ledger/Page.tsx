import { useState } from "react"
import { Trash2 } from "lucide-react"
import { BentoCard, MoneyText, PageTopBar, Pager } from "@/components/bento"
import { Button, EmptyState, RowSkeletonList, useConfirm, useDelayedFlag } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { cn } from "@/lib/utils"
import type { Transaction } from "@/types/api"
import {
  batchDeleteTransactions,
  useLedgerRefs,
  useTransactionsQuery,
  type LedgerFilters,
  type LedgerModalMode,
} from "./api"
import { CsvModal } from "./CsvModal"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { LedgerRow } from "./LedgerRow"
import { Quick } from "./QuickEntryModal"
import { TemplatesModal } from "./TemplatesModal"

export { Quick }

const defaultFilters = (): LedgerFilters => ({
  month: monthISO(),
  q: "",
  type: "",
  account_id: "",
  category_id: "",
  tag: "",
  start: "",
  end: "",
})

export function Ledger() {
  const { quick } = useApp()
  const confirm = useConfirm()
  const [filters, setFilters] = useState<LedgerFilters>(defaultFilters)
  const [page, setPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [editing, setEditing] = useState<Transaction | undefined>()
  const [modalMode, setModalMode] = useState<LedgerModalMode>("")

  const { accounts, expenseCats, incomeCats, tags } = useLedgerRefs()
  const allCats = [...expenseCats, ...incomeCats]
  const { data, isLoading, isFetching } = useTransactionsQuery(filters, page)
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimList = useDelayedFlag(isFetching && !!data, 240, 300)
  const hasFilters = Boolean(
    filters.q || filters.type || filters.account_id || filters.category_id || filters.tag || filters.start || filters.end,
  )

  const updateFilters = (patch: Partial<LedgerFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }))
    setPage(1)
    setSelectedIds([])
  }

  const resetFilters = () => {
    setFilters(defaultFilters())
    setPage(1)
    setSelectedIds([])
  }

  const toggleId = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleBatchDelete = async () => {
    if (!selectedIds.length) return
    const ok = await confirm({
      title: `删除选中的 ${selectedIds.length} 笔交易？`,
      description: "删除后对应账户余额将自动回滚。",
      confirmLabel: "删除",
      destructive: true,
    })
    if (ok) await batchDeleteTransactions(selectedIds, () => setSelectedIds([]))
  }

  return (
    <>
      <PageTopBar title="明细">
        {(
          [
            ["templates", "模板"],
            ["recurring", "周期"],
            ["csv", "CSV"],
          ] as const
        ).map(([key, label]) => (
          <Button key={key} variant="soft" size="sm" onClick={() => setModalMode(key)}>
            {label}
          </Button>
        ))}
      </PageTopBar>

      <BentoCard>
        <LedgerFilterBar
          filters={filters}
          accounts={accounts}
          categories={allCats}
          tags={tags}
          onChange={updateFilters}
          onReset={resetFilters}
        />

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--slot)]/75 px-3.5 py-2">
          <div className="flex flex-wrap items-center gap-4 text-[13px]">
            <span className="flex items-center gap-1.5 text-[var(--muted)]">
              <span>收入</span>
              <MoneyText value={data?.income_cents} className="text-[var(--accent-ink)]" />
            </span>
            <span className="flex items-center gap-1.5 text-[var(--muted)]">
              <span>支出</span>
              <MoneyText value={data?.expense_cents} className="text-[var(--ink)]" />
            </span>
          </div>
          {selectedIds.length > 0 && (
            <Button variant="danger" size="sm" onClick={() => void handleBatchDelete()}>
              <Trash2 size={13} />
              <span>删除所选 ({selectedIds.length})</span>
            </Button>
          )}
        </div>

        {showSkeleton ? (
          <RowSkeletonList rows={6} />
        ) : isLoading && !data ? (
          <div className="min-h-[180px]" aria-busy="true" />
        ) : !data?.items?.length ? (
          hasFilters ? (
            <EmptyState
              kind="no-results"
              title="没有匹配的交易"
              description="可调整关键词或清除当前筛选条件"
              action={<Button variant="secondary" size="sm" onClick={resetFilters}>清空筛选</Button>}
            />
          ) : (
            <EmptyState
              kind="first-use"
              title="本月还没有记账"
              description="记下第一笔收支，或通过 AI 一句话快速录入"
              action={<Button variant="primary" size="sm" onClick={() => quick()}>记一笔</Button>}
            />
          )
        ) : (
          <div className={cn("flex flex-col transition-opacity duration-150", dimList && "opacity-65")}>
            {data.items.map((t) => (
              <LedgerRow
                key={t.id}
                item={t}
                checked={selectedIds.includes(t.id)}
                onToggle={toggleId}
                onEdit={setEditing}
              />
            ))}
          </div>
        )}

        <Pager page={page} total={data?.total} size={30} onChange={setPage} />
      </BentoCard>

      {editing && <Quick initial={editing} close={() => setEditing(undefined)} />}
      {modalMode === "csv" && (
        <CsvModal
          accounts={accounts}
          start={filters.start}
          end={filters.end}
          close={() => setModalMode("")}
        />
      )}
      {(modalMode === "templates" || modalMode === "recurring") && (
        <TemplatesModal mode={modalMode} close={() => setModalMode("")} />
      )}
    </>
  )
}
