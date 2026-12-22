import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { FileSpreadsheet, MoreHorizontal, Repeat, StickyNote } from "lucide-react"
import { BentoCard, MoneyText, PageTopBar, Pager } from "@/components/bento"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, RowSkeletonList, useDebouncedValue, useDelayedFlag } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { cn } from "@/lib/utils"
import { LedgerMenuItems } from "@/tools/Shortcuts"
import type { Transaction } from "@/types/api"
import { filtersFromParams, useLedgerRefs, useTransactionsQuery, type LedgerFilters, type LedgerModalMode } from "./api"
import { useLedgerBatch } from "./useLedgerBatch"
import { useLedgerAction } from "./useLedgerAction"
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
  const { quick } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const paramsKey = searchParams.toString()
  const [prevKey, setPrevKey] = useState(paramsKey)
  const [filters, setFilters] = useState<LedgerFilters>(() => filtersFromParams(searchParams, monthISO()))
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Transaction | undefined>()
  const batch = useLedgerBatch(setEditing)
  const selectedIds = batch.selectedItems.map((t) => t.id)
  if (prevKey !== paramsKey) {
    setPrevKey(paramsKey)
    setFilters(filtersFromParams(searchParams, monthISO()))
    setPage(1)
    batch.clearSelection()
  }
  const [refundSource, setRefundSource] = useState<Transaction | undefined>()
  const [batchEditOpen, setBatchEditOpen] = useState(false)
  const [modalMode, setModalMode] = useState<LedgerModalMode>("")

  const debouncedQ = useDebouncedValue(filters.q, 200)
  const queryFilters = useMemo(() => ({ ...filters, q: debouncedQ }), [filters, debouncedQ])
  const { accounts, expenseCats, incomeCats, tags } = useLedgerRefs()
  const allCats = useMemo(() => [...expenseCats, ...incomeCats], [expenseCats, incomeCats])
  const { data, isLoading, isFetching, isPlaceholderData } = useTransactionsQuery(queryFilters, page)
  const latest = data?.items?.find((item) => item.id === (editing ?? refundSource)?.id)
  const pageToShow = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (pageToShow.current === null) return
    if (pageToShow.current === page && isPlaceholderData) return
    if (pageToShow.current === page && data) window.scrollTo({ top: 0, behavior: "instant" })
    pageToShow.current = null
  }, [page, data, isPlaceholderData])
  const groups = useMemo(() => groupTransactionsByDate(data?.items ?? []), [data?.items])
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimList = useDelayedFlag(isFetching && !!data, 240, 300)
  const hasFilters = Boolean(filters.q || filters.type || filters.account_id || filters.category_id || filters.tag || filters.start || filters.end || filters.min_amount_cents || filters.max_amount_cents)
  const scopedByTime = Boolean(filters.month || filters.start || filters.end)

  const updateFilters = (patch: Partial<LedgerFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }))
    setPage(1)
    batch.clearSelection()
  }
  const changePage = (next: number) => {
    pageToShow.current = next
    setPage(next)
    batch.clearSelection()
  }
  const resetFilters = () => {
    setFilters(defaultFilters())
    setPage(1)
    batch.clearSelection()
    if (searchParams.size) setSearchParams({}, { replace: true })
  }
  useLedgerAction(searchParams, setSearchParams, quick, () => setModalMode("csv"))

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
          <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
            {TOOL_ITEMS.map(([key, label, Icon]) => (
              <DropdownMenuItem key={key} onSelect={() => setModalMode(key)}>
                <Icon size={15} className="opacity-75" />
                <span>{label}</span>
              </DropdownMenuItem>
            ))}
            <LedgerMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
      </PageTopBar>

      <LedgerSummaryStrip incomeCents={data?.income_cents} expenseCents={data?.expense_cents} totalCount={data?.total} selectedCount={selectedIds.length} onBatchEdit={() => setBatchEditOpen(true)} onBatchDelete={() => void batch.remove()} onClearSelection={batch.clearSelection} />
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
                  <LedgerRow key={t.id} item={t} checked={selectedIds.includes(t.id)} selectionMode={selectedIds.length > 0} hideDate onToggle={() => batch.toggle(t)} onEdit={setEditing} />
                ))}
              </div>
            ))}
          </div>
        )}
        <Pager page={page} total={data?.total} size={30} onChange={changePage} />
      </BentoCard>

      {editing && <Quick initial={editing} latest={latest} close={() => setEditing(undefined)} onStartRefund={(tx) => { setEditing(undefined); setRefundSource(tx) }} />}
      {refundSource && (
        <Quick
          latest={latest}
          initial={{ type: "income", account_id: refundSource.account_id, amount_cents: Math.max(0, refundSource.amount_cents - (refundSource.refunded_cents ?? 0)), remark: `${refundSource.remark || refundSource.category_name || "支出"} 退款`, refund_source: refundSource }}
          close={() => setRefundSource(undefined)}
        />
      )}
      {batch.dialog}
      {batchEditOpen && <BatchEditModal items={batch.selectedItems} accounts={accounts} expenseCats={expenseCats} incomeCats={incomeCats} tags={tags} onClose={() => setBatchEditOpen(false)} onDone={batch.finish} />}
      {modalMode === "csv" && <CsvModal month={filters.month} accounts={accounts} start={filters.start} end={filters.end} close={() => setModalMode("")} />}
      {(modalMode === "templates" || modalMode === "recurring") && <TemplatesModal mode={modalMode} close={() => setModalMode("")} />}
    </>
  )
}
