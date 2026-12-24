import { ArrowUpRight } from "lucide-react"
import { useId, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { useBoxWidth } from "@/components/bento/SmoothChart"
import { sparkPaths } from "@/components/bento/chartMath"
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
  const valid = typeof valueCents === "number" && Number.isSafeInteger(valueCents)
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
        <strong className="min-w-0 break-all text-3xl tracking-tight">{text}</strong>
        {delta && <Badge tone={tone}>{delta.label}</Badge>}
      </div>
      {subtitle && <div className="mt-1 text-xs text-[var(--muted)]">{subtitle}</div>}
      {sparkline && sparkline.length >= 2 && <Sparkline points={sparkline} color={color} />}
      {href ? <Link to={href} {...trigger} /> : onClick ? <button type="button" {...trigger} /> : null}
    </Card>
  )
}

function Sparkline({ points, color }: { points: { value: number }[]; color: string }) {
  const gradient = useId()
  const [ref, width] = useBoxWidth<SVGSVGElement>()
  const curve = sparkPaths(points.map(p => p.value), width)
  return (
    <svg ref={ref} aria-hidden className="mt-3 block h-9 w-full" height={36} viewBox={`0 0 ${width} 36`}>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.24} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={curve.fill} fill={`url(#${gradient})`} />
      <path d={curve.stroke} fill="none" stroke={color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
