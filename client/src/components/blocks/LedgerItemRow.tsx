import type { ReactNode } from "react"
import { Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatBlockMoney } from "./formatBlockMoney"

export interface LedgerItemRowProps {
  title: ReactNode
  subtitle?: ReactNode
  amountCents: number
  type?: "expense" | "income" | "refund"
  categoryLabel?: string
  categoryTone?: string
  icon?: ReactNode
  badges?: { label: string; tone?: "default" | "accent" | "warn" | "danger" }[]
  hidden?: boolean
  checkable?: boolean
  checked?: boolean
  checkLabel?: string
  onToggleCheck?: () => void
  onClick?: () => void
  actions?: ReactNode
  className?: string
}

export function LedgerItemRow({
  title, subtitle, amountCents, type = "expense", categoryLabel, categoryTone, icon,
  badges, hidden, checkable, checked, checkLabel, onToggleCheck, onClick, actions, className,
}: LedgerItemRowProps) {
  const amount = formatBlockMoney(type === "expense" ? -Math.abs(amountCents) : Math.abs(amountCents), {
    signed: type !== "expense", hidden,
  })
  const content = (
    <>
      {icon && <span className="inline-flex max-w-[15%] shrink-0 overflow-hidden">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {(subtitle != null || categoryLabel || !!badges?.length) && (
          <span className="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden text-xs text-[var(--muted)]">
            {categoryLabel && <Badge style={{ color: categoryTone }} className="max-w-full overflow-hidden">{categoryLabel}</Badge>}
            {subtitle != null && <span className="truncate">{subtitle}</span>}
            {badges?.map(({ label, tone }, index) => (
              <Badge key={index} tone={tone === "default" ? "neutral" : tone}>{label}</Badge>
            ))}
          </span>
        )}
      </span>
      <span className={cn("max-w-[52%] truncate text-right font-medium tabular-nums", type === "expense" ? "text-[var(--danger)]" : "text-[var(--income)]")}>
        {amount}
      </span>
    </>
  )
  const mainClass = "flex min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-chip)] py-2.5 text-left"
  return (
    <div className={cn("flex min-w-0 items-center gap-2 rounded-[var(--radius-slot)] bg-[var(--card)] px-2 text-sm text-[var(--ink)] transition-colors duration-150 hover:bg-[var(--slot)] active:bg-[var(--slot)]", className)}>
      {checkable && (
        <button
          type="button"
          role="checkbox"
          aria-checked={Boolean(checked)}
          aria-label={checkLabel ?? "核对"}
          onClick={(event) => {
            event.stopPropagation()
            onToggleCheck?.()
          }}
          className="grid size-7 max-md:size-9 cursor-pointer transition-[border-color,background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.92] shrink-0 place-items-center rounded-[var(--radius-chip)] border border-[var(--edge-strong)] aria-checked:border-[var(--accent)] aria-checked:bg-[var(--accent-soft)]"
        >
          {checked && <Check aria-hidden size={16} strokeWidth={1.75} className="check-pop text-[var(--accent-ink)]" />}
        </button>
      )}
      {onClick ? (
        <button type="button" className={cn(mainClass, "cursor-pointer transition-[transform,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.99]")} onClick={onClick}>{content}</button>
      ) : (
        <div className={mainClass}>{content}</div>
      )}
      {actions && <div className="flex max-w-[30%] items-center gap-1 overflow-x-auto">{actions}</div>}
    </div>
  )
}
