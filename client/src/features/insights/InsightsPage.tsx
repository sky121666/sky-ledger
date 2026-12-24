import { useLocation, useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { BentoCard, BentoGrid, PageTopBar } from "@/components/bento"
import { Button, MonthPicker } from "@/components/ui"
import { useInsights, type CashFlow, type Monthly } from "./api"
import { AskLedger } from "./AskLedger"
import { Report } from "./Report"
import { Alerts } from "./Alerts"
import { Forecast } from "./Forecast"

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
  const report = useInsights<Monthly>(`analytics/insights?month=${encodeURIComponent(month)}`)
  return <>
    <PageTopBar title="月度报告"><MonthPicker value={month} onChange={setMonth} /></PageTopBar>
    <BentoGrid>
      <BentoCard span={12} title="自动月报">
        {report.data ? <Report report={report.data} /> : <ReadState error={report.error} retry={report.refetch} />}
      </BentoCard>
      {report.data && <Alerts report={report.data} />}
    </BentoGrid>
  </>
}

export function ForecastTool() {
  const forecast = useInsights<CashFlow>("analytics/cash-flow")
  return <>
    <PageTopBar title="现金流预测" />
    <BentoGrid>
      <BentoCard span={12} title="本月现金流预测">
        {forecast.data ? <Forecast data={forecast.data} /> : <ReadState error={forecast.error} retry={forecast.refetch} />}
      </BentoCard>
    </BentoGrid>
  </>
}
