import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button, Card, CardHeader, CardTitle, Tip } from "@/components/ui"

export { BentoGrid, BentoSkeleton } from "./BentoSkeleton"
export { SatinCard } from "./SatinCard"

export function BentoCard({
  title,
  span = 12,
  href,
  action,
  className,
  style,
  children,
}: {
  title?: ReactNode
  span?: 4 | 5 | 6 | 7 | 8 | 12 | "auto" | number
  href?: string
  action?: ReactNode
  className?: string
  style?: React.CSSProperties
  children: ReactNode
}) {
  const spanClass =
    span === "auto"
      ? undefined
      : span === 4
        ? "col-span-4 max-lg:col-span-6 max-md:col-span-12"
        : span === 5
          ? "col-span-5 max-lg:col-span-12"
          : span === 6
            ? "col-span-6 max-md:col-span-12"
            : span === 7
              ? "col-span-7 max-lg:col-span-12"
              : span === 8
                ? "col-span-8 max-md:col-span-12"
                : "col-span-12"
  return (
    <Card className={cn(spanClass, className)} style={style}>
      {(title || href || action) && (
        <CardHeader>
          {title ? <CardTitle className="sky-card-title min-w-0">{title}</CardTitle> : <span />}
          <div className="flex items-center gap-1.5">
            {action}
            {href && (
              <Tip label="查看详情">
                <Link
                  to={href}
                  aria-label="展开"
                  className="-mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-chip)] text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]"
                >
                  <ChevronRight size={16} strokeWidth={1.75} />
                </Link>
              </Tip>
            )}
          </div>
        </CardHeader>
      )}
      {children}
    </Card>
  )
}

export function PageTopBar({ title, children }: { title: string; children?: ReactNode }) {
  const hasActions = children !== undefined && children !== null && children !== false
  return (
    <header className="sky-page-bar">
      <h1 className="sky-page-bar-title">{title}</h1>
      {hasActions && <div className="sky-page-bar-actions">{children}</div>}
    </header>
  )
}

export function CleanRow({
  icon,
  title,
  sub,
  children,
  onClick,
  interactiveContainer = "button",
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  sub?: ReactNode
  children?: ReactNode
  onClick?: () => void
  interactiveContainer?: "button" | "div"
  className?: string
}) {
  const Tag = onClick ? interactiveContainer : "div"
  const interactiveDiv = Tag === "div" && onClick
  return (
    <Tag
      type={Tag === "button" ? "button" : undefined}
      role={interactiveDiv ? "button" : undefined}
      tabIndex={interactiveDiv ? 0 : undefined}
      onKeyDown={interactiveDiv ? (e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault()
          onClick()
        }
      } : undefined}
      onClick={onClick}
      className={cn(
        "relative flex min-h-[54px] w-full items-center gap-3 py-2.5 text-left",
        onClick && "cursor-pointer before:pointer-events-none before:absolute before:-inset-x-2 before:inset-y-[3px] before:rounded-[var(--radius-slot)] before:transition-colors hover:before:bg-[var(--slot)]/75",
        className,
      )}
    >
      {icon && <div className="relative z-[1] shrink-0">{icon}</div>}
      <div className="relative z-[1] min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-[var(--ink)]">{title}</div>
        {sub && <div className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-[var(--muted)]">{sub}</div>}
      </div>
      {children && <div className="relative z-[1] flex shrink-0 items-center gap-2">{children}</div>}
    </Tag>
  )
}

export function Pager({
  page,
  total,
  size,
  onChange,
}: {
  page: number
  total?: number
  size: number
  onChange: (page: number) => void
}) {
  if (!total || total <= size) return null
  const pages = Math.ceil(total / size)
  return (
    <div className="mt-4 flex items-center justify-between pt-3">
      <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={15} />
        上一页
      </Button>
      <span className="text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
        {page} / {pages}
      </span>
      <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
        <ChevronRight size={15} />
      </Button>
    </div>
  )
}
