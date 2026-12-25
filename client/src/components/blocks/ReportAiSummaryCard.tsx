import { useEffect, useState } from "react"
import { CheckCircle2, Lightbulb, RefreshCw, Sparkles } from "lucide-react"
import { Badge, Button, Card } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import { api } from "@/platform/bridge"
import type { ReportAiSummary } from "@/types/api"

type Props = {
  scope: "month" | "year"
  month?: string
  year?: string
  className?: string
}

function maskMoneyText(text: string, hide: boolean) {
  return hide ? text.replace(/¥[\d,]+(?:\.\d{1,2})?/g, "¥****") : text
}

export function ReportAiSummaryCard({ scope, month, year, className }: Props) {
  const { prefs } = useApp()
  const [summary, setSummary] = useState<ReportAiSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    setSummary(null)
    setError("")
  }, [scope, month, year])

  if (prefs.ai_enabled === false) return null

  const hide = prefs.hide_amounts

  const generate = async () => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const payload = scope === "month" ? { scope, month } : { scope, year }
      const res = (await api("ai/report-summary", "POST", payload)) as ReportAiSummary
      setSummary(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : "生成简评失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className={cn("print:hidden", className)} aria-label="AI 简评">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles size={16} strokeWidth={1.75} className="shrink-0 text-[var(--accent-ink)]" aria-hidden />
          <span className="text-[14px] font-semibold text-[var(--ink)]">AI 简评</span>
          {summary && (
            <Badge tone={summary.source === "ai" ? "accent" : "neutral"}>
              {summary.source === "ai" ? "AI 诊断" : "本地规则"}
            </Badge>
          )}
        </div>
        <Button
          type="button"
          variant={summary ? "ghost" : "soft"}
          size="sm"
          loading={busy}
          disabled={busy}
          onClick={() => void generate()}
          className="h-8 gap-1.5 rounded-[var(--radius-chip)] px-3 text-xs"
        >
          {summary ? <RefreshCw size={13} strokeWidth={1.75} aria-hidden /> : <Sparkles size={13} strokeWidth={1.75} aria-hidden />}
          {summary ? "重新生成" : "生成简评"}
        </Button>
      </div>

      {!summary && !error && (
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--muted)]">
          按需基于{scope === "month" ? "本月" : "本年"}精确统计汇总生成收支要点与优化建议，仅在点击时触发。
        </p>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{error}</p>
      )}

      {summary && (
        <div className="mt-3 space-y-3 text-[13px] leading-relaxed">
          <p className="font-medium text-[var(--ink)]">{maskMoneyText(summary.headline, hide)}</p>
          {summary.highlights.length > 0 && (
            <ul className="space-y-1.5 text-[var(--ink-secondary)]">
              {summary.highlights.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2 size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[var(--accent-ink)]" aria-hidden />
                  <span>{maskMoneyText(item, hide)}</span>
                </li>
              ))}
            </ul>
          )}
          {summary.suggestions.length > 0 && (
            <ul className="space-y-1.5 rounded-[var(--radius-slot)] bg-[var(--slot)] px-3 py-2 text-[12.5px] text-[var(--muted)]">
              {summary.suggestions.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Lightbulb size={14} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[var(--warn)]" aria-hidden />
                  <span className="text-[var(--ink)]">{maskMoneyText(item, hide)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
