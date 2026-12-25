import { useState, type ReactNode } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import { ChevronLeft, ChevronRight, Printer } from "lucide-react"
import { todayISO, useApp } from "@/core"
import { PageTopBar } from "@/components/bento"
import { ReportAiSummaryCard } from "@/components/blocks"
import { Button, EmptyState, Select } from "@/components/ui"
import { mobile } from "@/platform/bridge"
import { android, ledgerPlugin } from "@/platform/ledgerNative"
import { useYearReport } from "./api"
import { Report } from "./Report"
import { printStyles } from "./print"

function years(selected: string, today: string) {
  const options = new Set([selected])
  for (let i = 1; i > -29; i--) options.add(String(Number(today) + i))
  return [...options].sort().reverse().map((value) => ({ value, label: `${value} 年` }))
}

export function YearlyPage({ title = "年度报告", tabs }: { title?: string; tabs?: ReactNode } = {}) {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const today = todayISO().slice(0, 4)
  const requested = params.get("year") ?? ""
  const year = /^\d{4}$/.test(requested) && requested !== "0000" ? requested : today
  const { data, isFetching, isError, error, refetch } = useYearReport(year)
  const hidden = useApp().prefs.hide_amounts
  const [failedPrint, setFailedPrint] = useState(false)
  const [printing, setPrinting] = useState(false)
  const ready = !!data && !isFetching && !isError && !hidden && !printing

  function selectYear(value: string) {
    setFailedPrint(false)
    const next = new URLSearchParams(params)
    next.set("year", value.padStart(4, "0"))
    setParams(next, { replace: true, state })
  }

  async function print() {
    if (!ready) return
    setFailedPrint(false)
    try {
      if (!mobile) return window.print()
      setPrinting(true)
      const result = await ledgerPlugin.printPage({ name: `sky-ledger-${year}` })
      if (result?.status !== "presented" && result?.status !== "cancelled") setFailedPrint(true)
    } catch {
      setFailedPrint(true)
    } finally {
      setPrinting(false)
    }
  }

  return (
    <>
      <style media="print">{printStyles}</style>
      <PageTopBar title={title}>
        <div className="flex items-center">
          <Button aria-label="上一年" variant="icon" size="icon" disabled={printing || year === "0001"}
            onClick={() => selectYear(String(Number(year) - 1))}><ChevronLeft size={17} aria-hidden /></Button>
          <Select ariaLabel="选择年份" value={year} disabled={printing} onValueChange={selectYear} options={years(year, today)}
            className="h-9 w-[104px] rounded-full font-medium tabular-nums" />
          <Button aria-label="下一年" variant="icon" size="icon" disabled={printing || year === "9999"}
            onClick={() => selectYear(String(Number(year) + 1))}><ChevronRight size={17} aria-hidden /></Button>
        </div>
        <Button variant="primary" disabled={!ready} loading={printing} onClick={print} aria-describedby="yearly-export-help">
          <Printer size={16} aria-hidden />导出 PDF
        </Button>
      </PageTopBar>
      {tabs}
      <ReportAiSummaryCard scope="year" year={year} className="mb-4" />
      <p id="yearly-export-help" className="mb-4 text-[13px] leading-relaxed text-[var(--muted)]">
        {hidden ? "金额已隐藏。请先取消隐藏，再导出年度报告。"
          : mobile && !android ? "导出会打开系统打印。在打印预览中点分享，可将 PDF 存储到“文件”。"
          : mobile ? "导出会打开系统打印。请选择“另存为 PDF”和 A4 纸张。"
          : "导出会打开系统打印。请选择“另存为 PDF”和 A4 纸张，关闭页眉和页脚。"}
      </p>
      {failedPrint && <p role="alert" className="mb-3 text-[var(--danger)]">无法打开打印，请用支持打印的浏览器打开年度报告。</p>}
      {isError ? (
        <EmptyState kind="failed" title="年度报告加载失败" description={error.message}
          action={<Button onClick={() => void refetch()}>重试</Button>} />
      ) : !data ? (
        <p role="status" className="py-12 text-center text-[var(--muted)]">正在读取 {year} 年收支…</p>
      ) : <Report key={year} report={data} hidden={hidden} />}
    </>
  )
}
