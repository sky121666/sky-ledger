import { useState } from "react"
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

export function InsightsPage() {
  const [month, setMonth] = useState(monthISO)
  const report = useInsights<Monthly>(`analytics/insights?month=${encodeURIComponent(month)}`)
  const forecast = useInsights<CashFlow>("analytics/cash-flow")
  return (
    <>
      <PageTopBar title="智能查账与月报" />
      <BentoGrid>
        <AskLedger />
        <BentoCard span={7} title="自动月报" action={<MonthPicker value={month} onChange={setMonth} />}>
          {report.data ? <Report report={report.data} /> : <ReadState error={report.error} retry={report.refetch} />}
        </BentoCard>
        <BentoCard span={5} title="本月现金流预测">
          {forecast.data ? <Forecast data={forecast.data} /> : <ReadState error={forecast.error} retry={forecast.refetch} />}
        </BentoCard>
        {report.data && <Alerts report={report.data} />}
      </BentoGrid>
    </>
  )
}
