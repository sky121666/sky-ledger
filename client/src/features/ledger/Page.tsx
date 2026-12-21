import { useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { FileSpreadsheet, MoreHorizontal, Repeat, StickyNote } from "lucide-react"
import { BentoCard, MoneyText, PageTopBar, Pager } from "@/components/bento"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, RowSkeletonList, useConfirm, useDebouncedValue, useDelayedFlag } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { cn } from "@/lib/utils"
import type { Transaction } from "@/types/api"
import { batchDeleteTransactions, filtersFromParams, useLedgerRefs, useTransactionsQuery, type LedgerFilters, type LedgerModalMode } from "./api"
import { BatchEditModal } from "./BatchEditModal"
import { CsvModal } from "./CsvModal"
import { DuplicateSuspectBanner } from "./DuplicateSuspectBanner"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { LedgerRow } from "./LedgerRow"
import { groupTransactionsByDate, LedgerSummaryStrip } from "./LedgerSummaryStrip"
import { Quick } from "./QuickEntryModal"
import { TemplatesModal } from "./TemplatesModal"

export { Quick }
const defaultFilters = (): LedgerFilters => filtersFromParams(new URLSearchParams(), monthISO())
const TOOL_ITEMS = [
  ["templates", "记账模板", StickyNote],
  ["recurring", "周期记账", Repeat],
  ["csv", "导入 / 导出 CSV", FileSpreadsheet],
] as const

export function Ledger() {
  const { user, quick } = useApp()
  const confirm = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()
  const paramsKey = searchParams.toString()
  const [prevKey, setPrevKey] = useState(paramsKey)
  const [filters, setFilters] = useState<LedgerFilters>(() => filtersFromParams(searchParams, monthISO()))
  const [page, setPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  if (prevKey !== paramsKey) {
    setPrevKey(paramsKey)
    setFilters(filtersFromParams(searchParams, monthISO()))
    setPage(1)
    setSelectedIds([])
  }
  const [editing, setEditing] = useState<Transaction | undefined>()
  const [refundSource, setRefundSource] = useState<Transaction | undefined>()
  const [batchEditOpen, setBatchEditOpen] = useState(false)
  const [modalMode, setModalMode] = useState<LedgerModalMode>("")

  const debouncedQ = useDebouncedValue(filters.q, 200)
  const queryFilters = useMemo(() => ({ ...filters, q: debouncedQ }), [filters, debouncedQ])
  const { accounts, expenseCats, incomeCats, tags } = useLedgerRefs()
  const allCats = useMemo(() => [...expenseCats, ...incomeCats], [expenseCats, incomeCats])
  const { data, isLoading, isFetching } = useTransactionsQuery(queryFilters, page)
  const groups = useMemo(() => groupTransactionsByDate(data?.items ?? []), [data?.items])
  const selectedItems = useMemo(() => (data?.items ?? []).filter((t) => selectedIds.includes(t.id)), [data?.items, selectedIds])
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimList = useDelayedFlag(isFetching && !!data, 240, 300)
  const hasFilters = Boolean(filters.q || filters.type || filters.account_id || filters.category_id || filters.tag || filters.start || filters.end || filters.min_amount_cents || filters.max_amount_cents)
  const scopedByTime = Boolean(filters.month || filters.start || filters.end)

  const updateFilters = (patch: Partial<LedgerFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }))
    setPage(1)
    setSelectedIds([])
  }
  const changePage = (next: number) => {
    setPage(next)
    setSelectedIds([])
  }
  const resetFilters = () => {
    setFilters(defaultFilters())
    setPage(1)
    setSelectedIds([])
    if (searchParams.size) setSearchParams({}, { replace: true })
  }
  const toggleId = (id: number) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const handleBatchDelete = async () => {
    if (!selectedIds.length) return
    const ok = await confirm({ title: `删除选中的 ${selectedIds.length} 笔交易？`, description: "删除后对应账户余额将自动回滚。", confirmLabel: "删除", destructive: true })
    if (ok) await batchDeleteTransactions(selectedIds, () => setSelectedIds([]), user)
  }

  return (
    <>
      <PageTopBar title="明细">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="soft" size="sm">
              <MoreHorizontal size={15} />
              <span>工具</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {TOOL_ITEMS.map(([key, label, Icon]) => (
              <DropdownMenuItem key={key} onSelect={() => setModalMode(key)}>
                <Icon size={15} className="opacity-75" />
                <span>{label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </PageTopBar>

      <LedgerSummaryStrip incomeCents={data?.income_cents} expenseCents={data?.expense_cents} totalCount={data?.total} selectedCount={selectedIds.length} onBatchEdit={() => setBatchEditOpen(true)} onBatchDelete={() => void handleBatchDelete()} onClearSelection={() => setSelectedIds([])} />
      <DuplicateSuspectBanner />
      <BentoCard>
        <LedgerFilterBar filters={filters} accounts={accounts} categories={allCats} tags={tags} onChange={updateFilters} onReset={resetFilters} />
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
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {filters.q && scopedByTime && (
                    <Button variant="primary" size="sm" onClick={() => updateFilters({ month: "", start: "", end: "" })}>在全部历史中搜索</Button>
                  )}
                  <Button variant="secondary" size="sm" onClick={resetFilters}>清空筛选</Button>
                </div>
              }
            />
          ) : (
            <EmptyState kind="first-use" title="本月还没有记账" description="记下第一笔收支，或通过 AI 一句话快速录入" action={<Button variant="primary" size="sm" onClick={() => quick()}>记一笔</Button>} />
          )
        ) : (
          <div className={cn("flex flex-col gap-3 transition-opacity duration-150", dimList && "opacity-65")}>
            {groups.map((group) => (
              <div key={group.date}>
                <div className="mb-1 flex items-center justify-between gap-2 rounded-xl bg-[var(--slot)]/75 px-3 py-1.5 text-[12px] font-medium text-[var(--muted)]">
                  <span className="tabular-nums">{group.label}</span>
                  <span className="flex shrink-0 items-center gap-3 tabular-nums">
                    {group.incomeCents > 0 && <span>收 <MoneyText value={group.incomeCents} className="text-[var(--income)]" /></span>}
                    {group.expenseCents > 0 && <span>支 <MoneyText value={group.expenseCents} className="text-[var(--ink-secondary)]" /></span>}
                  </span>
                </div>
                {group.items.map((t) => (
                  <LedgerRow key={t.id} item={t} checked={selectedIds.includes(t.id)} selectionMode={selectedIds.length > 0} hideDate onToggle={toggleId} onEdit={setEditing} />
                ))}
              </div>
            ))}
          </div>
        )}
        <Pager page={page} total={data?.total} size={30} onChange={changePage} />
      </BentoCard>

      {editing && <Quick initial={editing} close={() => setEditing(undefined)} onStartRefund={(tx) => { setEditing(undefined); setRefundSource(tx) }} />}
      {refundSource && (
        <Quick
          initial={{ type: "income", account_id: refundSource.account_id, amount_cents: Math.max(0, refundSource.amount_cents - (refundSource.refunded_cents ?? 0)), remark: `${refundSource.remark || refundSource.category_name || "支出"} 退款`, refund_source: refundSource }}
          close={() => setRefundSource(undefined)}
        />
      )}
      {batchEditOpen && <BatchEditModal items={selectedItems} accounts={accounts} expenseCats={expenseCats} incomeCats={incomeCats} tags={tags} onClose={() => setBatchEditOpen(false)} onDone={() => setSelectedIds([])} />}
      {modalMode === "csv" && <CsvModal month={filters.month} accounts={accounts} start={filters.start} end={filters.end} close={() => setModalMode("")} />}
      {(modalMode === "templates" || modalMode === "recurring") && <TemplatesModal mode={modalMode} close={() => setModalMode("")} />}
    </>
  )
}
