import { Link, useLocation, useSearchParams } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { monthISO } from "@/core"
import { BentoCard, BentoGrid, PageTopBar } from "@/components/bento"
import { ReportAiSummaryCard } from "@/components/blocks"
import { Button, MonthPicker, buttonVariants } from "@/components/ui"
import { useInsights, type Monthly } from "./api"
import { AskLedger } from "./AskLedger"
import { Report } from "./Report"
import { Alerts } from "./Alerts"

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
  const raw = params.get("month") ?? ""
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : monthISO()
  function setMonth(value: string) {
    const next = new URLSearchParams(params)
    next.set("month", value)
    setParams(next, { replace: true, state })
  }
  return <>
    <PageTopBar title="月度报告">
      <MonthPicker value={month} onChange={setMonth} />
      <Link to="/analytics?period=year" className={buttonVariants({ variant: "soft", size: "sm", className: "no-underline" })}>
        年度统计<ArrowUpRight size={14} aria-hidden />
      </Link>
    </PageTopBar>
    <MonthlyPanel month={month} />
  </>
}
