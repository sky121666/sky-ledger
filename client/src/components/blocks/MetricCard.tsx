import NumberFlow from "@number-flow/react"
import { ArrowUpRight } from "lucide-react"
import { useId, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { Area, AreaChart, ResponsiveContainer } from "recharts"
import { Badge, Card, CardHeader, CardTitle } from "@/components/ui"
import { cn } from "@/lib/utils"
import { formatBlockMoney } from "./formatBlockMoney"

export interface MetricCardProps {
  title: ReactNode
  valueCents?: number | null
  valueText?: string
  hidden?: boolean
  signed?: boolean
  delta?: { label: string; tone?: "positive" | "negative" | "neutral" }
  sparkline?: { value: number }[]
  subtitle?: ReactNode
  href?: string
  onClick?: () => void
  action?: ReactNode
  className?: string
}

export function MetricCard({
  title, valueCents, valueText, hidden, signed, delta, sparkline, subtitle, href, onClick, action, className,
}: MetricCardProps) {
  const titleId = useId()
  const gradient = useId()
  const valid = typeof valueCents === "number" && Number.isSafeInteger(valueCents)
  const live = valid && !hidden && typeof window !== "undefined" && typeof customElements !== "undefined" && !import.meta.env.VITEST
  const text = !hidden && !valid && valueText != null ? valueText : formatBlockMoney(valueCents, { signed, hidden })
  const tone = delta?.tone === "negative" ? "danger" : delta?.tone === "positive" ? "accent" : "neutral"
  const color = tone === "danger" ? "var(--danger)" : tone === "accent" ? "var(--income)" : "var(--accent)"
  const trigger = {
    "aria-labelledby": titleId,
    className: "absolute inset-0 rounded-[var(--radius-card)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
    onClick,
  }
  return (
    <Card className={cn("relative tabular-nums", className)}>
      <CardHeader className="mb-2">
        <CardTitle id={titleId}>{title}</CardTitle>
        <div className="flex items-center gap-2">
          {action && <div className="relative z-10">{action}</div>}
          {(href || onClick) && <ArrowUpRight aria-hidden size={16} strokeWidth={1.75} className="text-[var(--muted)]" />}
        </div>
      </CardHeader>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 break-all text-3xl tracking-tight">
          {live ? (
            <>
              <span className="sr-only">{text}</span>
              <span aria-hidden>
                <NumberFlow value={Math.abs(valueCents) / 100} locales="zh-CN"
                  prefix={valueCents < 0 ? "−¥" : signed && valueCents > 0 ? "+¥" : "¥"}
                  format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} />
              </span>
            </>
          ) : text}
        </strong>
        {delta && <Badge tone={tone}>{delta.label}</Badge>}
      </div>
      {subtitle && <div className="mt-1 text-xs text-[var(--muted)]">{subtitle}</div>}
      {sparkline && sparkline.length >= 2 && (
        <div aria-hidden className="mt-3 h-9">
          <ResponsiveContainer width="100%" height={36}>
            <AreaChart data={sparkline} accessibilityLayer={false} margin={{ top: 2, bottom: 0, left: 0, right: 0 }}>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.24} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey="value" stroke={color} strokeWidth={1.75} fill={`url(#${gradient})`}
                isAnimationActive={false} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      {href ? <Link to={href} {...trigger} /> : onClick ? <button type="button" {...trigger} /> : null}
    </Card>
  )
}
