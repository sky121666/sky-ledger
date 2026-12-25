import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { CalendarDays, Download, Ellipsis, FileSpreadsheet, ListChecks } from "lucide-react"
import { BentoCard, PageTopBar, Pager } from "@/components/bento"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, MonthPicker, useDebouncedValue } from "@/components/ui"
import { monthISO, notify, useApp } from "@/core"
import { exportError, notifyExport } from "@/lib/exportReceipt"
import { LedgerMenuItems } from "@/tools/Shortcuts"
import type { Transaction } from "@/types/api"
import { exportLedgerCsv, filtersFromParams, useLedgerRefs, useTransactionsQuery, type LedgerFilters } from "./api"
import { useLedgerBatch } from "./useLedgerBatch"
import { useLedgerAction } from "./useLedgerAction"
import { BatchEditModal } from "./BatchEditModal"
import { CsvModal } from "./CsvModal"
import { DuplicateSuspectBanner } from "./DuplicateSuspectBanner"
import { LedgerCalendarPanel } from "./LedgerCalendarPanel"
import { LedgerFilterBar } from "./LedgerFilterBar"
import { LedgerDayList } from "./LedgerDayList"
import { LedgerSummaryStrip } from "./LedgerSummaryStrip"
import { Quick } from "./QuickEntryModal"

export { Quick }
const defaultFilters = (): LedgerFilters => filtersFromParams(new URLSearchParams(), monthISO())

export function Ledger() {
  const { quick, prefs } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const paramsKey = searchParams.toString()
  const [prevKey, setPrevKey] = useState(paramsKey)
  const [filters, setFilters] = useState<LedgerFilters>(() => filtersFromParams(searchParams, monthISO()))
  const [page, setPage] = useState(1)
  const [quickDate, setQuickDate] = useState("")
  const [editing, setEditing] = useState<Transaction | undefined>()
  const batch = useLedgerBatch(setEditing)
  const selectedIds = batch.selectedItems.map((t) => t.id)
  const [batchOpen, setBatchOpen] = useState(false)
  const selectionMode = batchOpen || selectedIds.length > 0
  const exitBatch = () => {
    setBatchOpen(false)
    batch.clearSelection()
  }
  if (prevKey !== paramsKey) {
    setPrevKey(paramsKey)
    setFilters(filtersFromParams(searchParams, monthISO()))
    setPage(1)
    batch.clearSelection()
  }
  const [refundSource, setRefundSource] = useState<Transaction | undefined>()
  const [batchEditOpen, setBatchEditOpen] = useState(false)
  const [csvOpen, setCsvOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const debouncedQ = useDebouncedValue(filters.q, 200)
  const queryFilters = useMemo(() => ({ ...filters, q: debouncedQ }), [filters, debouncedQ])
  const { accounts, expenseCats, incomeCats, tags } = useLedgerRefs()
  const allCats = useMemo(() => [...expenseCats, ...incomeCats], [expenseCats, incomeCats])
  const { start, end, month, min_amount_cents: min, max_amount_cents: max } = filters
  const isAllTime = !month && !start && !end
  const selectedDate = start && start === end ? start : ""
  const calendarMonth = month || (selectedDate ? selectedDate.slice(0, 7) : monthISO())
  const amount = min && max ? `${Number(min) / 100} ~ ${Number(max) / 100}`
    : min ? `最低 ${Number(min) / 100}` : max ? `最高 ${Number(max) / 100}` : ""
  const { data, isLoading, isFetching, isPlaceholderData, isError, refetch } = useTransactionsQuery(queryFilters, page)
  const stale = isPlaceholderData || debouncedQ !== filters.q
  const expired = !stale && !!data && selectedIds.some((id) => !data.items?.some((item) => item.id === id))
  useEffect(() => {
    if (!expired) return
    batch.clearSelection()
    setBatchEditOpen(false)
  }, [expired, batch.clearSelection])
  const latest = data?.items?.find((item) => item.id === (editing ?? refundSource)?.id)
  const pageToShow = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (pageToShow.current === null) return
    if (pageToShow.current === page && isPlaceholderData) return
    if (pageToShow.current === page && data) window.scrollTo({ top: 0, behavior: "instant" })
    pageToShow.current = null
  }, [page, data, isPlaceholderData])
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
  useLedgerAction(searchParams, setSearchParams, quick, () => setCsvOpen(true), setQuickDate)

  return (
    <>
      <PageTopBar title="明细">
        {!isAllTime && (
          <>
            <MonthPicker value={calendarMonth} className="max-sm:gap-1 max-sm:px-2.5"
              onChange={(m) => updateFilters({ month: m, start: "", end: "" })} />
            <Button variant={calendarOpen || selectedDate ? "accent" : "soft"} size="sm"
              aria-label="日历" title="收支日历" aria-expanded={calendarOpen}
              onClick={() => setCalendarOpen((v) => !v)}
              className="h-9 w-9 rounded-[var(--radius-slot)] p-0 max-md:size-10">
              <CalendarDays size={16} />
            </Button>
          </>
        )}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="soft" size="sm" aria-label="工具" title="工具" className="h-9 w-9 rounded-[var(--radius-slot)] p-0 max-md:size-10">
              <Ellipsis size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
            <DropdownMenuItem onSelect={() => selectionMode ? exitBatch() : setBatchOpen(true)}>
              <ListChecks size={15} strokeWidth={1.75} className="opacity-75" />
              <span>{selectionMode ? "退出批量选择" : "批量选择"}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setCsvOpen(true)}>
              <FileSpreadsheet size={15} className="opacity-75" />
              <span>导入 / 导出 CSV</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => {
              void exportLedgerCsv(queryFilters).then((status) => notifyExport(status, "流水 CSV"))
                .catch((error) => notify("导出流水失败，" + exportError(error)))
            }}>
              <Download size={15} strokeWidth={1.75} className="opacity-75" />
              <span>导出当前筛选 CSV</span>
            </DropdownMenuItem>
            <LedgerMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
      </PageTopBar>

      <div className="collapse-grid motion-reduce:transition-none" data-open={calendarOpen && !isAllTime} inert={!calendarOpen || isAllTime} aria-hidden={!calendarOpen || isAllTime}>
        <div className="collapse-grid-inner">
          <div className="mb-3.5">
            <LedgerCalendarPanel open={calendarOpen && !isAllTime} month={calendarMonth} selectedDate={selectedDate}
              onQuickAddDate={setQuickDate}
              onSelectDate={(date) => updateFilters(date ? { start: date, end: date, month: "" } : { start: "", end: "", month: calendarMonth })} />
          </div>
        </div>
      </div>

      <LedgerSummaryStrip disabled={stale || expired || !data}
        selectedCount={selectedIds.length} onBatchEdit={() => setBatchEditOpen(true)} onBatchDelete={() => void batch.remove()} onClearSelection={exitBatch} />
      <DuplicateSuspectBanner />
      <BentoCard>
        <LedgerFilterBar filters={filters} accounts={accounts} categories={allCats} tags={tags} onChange={updateFilters} onReset={resetFilters}
          amountLabel={prefs.hide_amounts ? "金额区间" : `金额：${amount}`} selectionMode={selectionMode} onToggleSelection={exitBatch} />
        <LedgerDayList disabled={stale} isError={isError} onRetry={() => void refetch()}
          items={data?.items} isLoading={isLoading} isFetching={isFetching}
          filters={filters} updateFilters={updateFilters} resetFilters={resetFilters}
          selectedIds={selectedIds} selectionMode={selectionMode} onToggle={batch.toggle} onEdit={setEditing} />
        <Pager page={page} total={data?.total} size={30} onChange={changePage} />
      </BentoCard>

      {quickDate && <Quick initial={{ occurred_on: quickDate }} close={() => setQuickDate("")} />}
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
      {csvOpen && <CsvModal filters={queryFilters} month={filters.month} accounts={accounts} start={filters.start} end={filters.end} close={() => setCsvOpen(false)} />}
    </>
  )
}
