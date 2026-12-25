import { lazy, Suspense } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { BentoCard, BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { ReportAiSummaryCard } from "@/components/blocks"
import { Button, MonthPicker, SegmentedControl } from "@/components/ui"
import { useInsights, type Monthly } from "./api"
import { AskLedger } from "./AskLedger"
import { Report } from "./Report"
import { Alerts } from "./Alerts"

const LazyYearly = lazy(() => import("@/features/yearly").then((m) => ({ default: m.Tool })))
const REPORT_TABS = { monthly: "月度报告", yearly: "年度报告" } as const
type ReportTab = keyof typeof REPORT_TABS

function ReadState({ error, retry }: { error: Error | null; retry: () => void }) {
  if (!error) return <div role="status" aria-label="正在读取账本" className="grid h-[28rem] gap-4 motion-safe:animate-pulse">
    {["w-2/3", "w-full", "w-full", "w-5/6", "w-full"].map((width, i) =>
      <div key={i} className={`${width} rounded-[var(--radius-card)] bg-[var(--slot)]`} />)}
  </div>
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
      {error.message}<Button onClick={retry}>重试</Button>
    </div>
  )
}

export function AskTool() {
  return <>
    <PageTopBar title="智能查账" />
    <BentoGrid><AskLedger /></BentoGrid>
  </>
}

function MonthlyPanel({ month }: { month: string }) {
  const report = useInsights<Monthly>(`analytics/insights?month=${encodeURIComponent(month)}`)
  return (
    <>
      <ReportAiSummaryCard scope="month" month={month} className="mb-4" />
      <BentoGrid>
        <BentoCard span={12} title="自动月报">
          {report.data ? <Report report={report.data} /> : <ReadState error={report.error} retry={report.refetch} />}
        </BentoCard>
        {report.data && <Alerts report={report.data} />}
      </BentoGrid>
    </>
  )
}

export function ReportTool() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const tab: ReportTab = params.get("tab") === "yearly" ? "yearly" : "monthly"
  const raw = params.get("month") ?? ""
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : monthISO()
  function setMonth(value: string) {
    const next = new URLSearchParams(params)
    next.set("month", value)
    setParams(next, { replace: true, state })
  }
  function setTab(nextTab: ReportTab) {
    const next = new URLSearchParams(params)
    if (nextTab === "yearly") {
      next.set("tab", "yearly")
      if (!next.get("year")) next.set("year", month.slice(0, 4))
      next.delete("month")
    } else {
      next.delete("tab")
      next.delete("year")
    }
    setParams(next, { replace: true, state })
  }
  const tabs = (
    <div className="mb-4 print:hidden">
      <SegmentedControl value={tab} onChange={setTab} items={REPORT_TABS} />
    </div>
  )
  if (tab === "yearly") {
    return (
      <Suspense fallback={<BentoSkeleton />}>
        <LazyYearly title="财务报告" tabs={tabs} />
      </Suspense>
    )
  }
  return <>
    <PageTopBar title="财务报告"><MonthPicker value={month} onChange={setMonth} /></PageTopBar>
    {tabs}
    <MonthlyPanel month={month} />
  </>
}
