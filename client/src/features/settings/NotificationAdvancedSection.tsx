import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"

export function NotificationAdvancedSection({
  title = "高级设置",
  hint,
  children,
}: {
  title?: string
  hint?: string
  children: ReactNode
}) {
  return (
    <details className="group rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/45">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-[12.5px] font-medium text-[var(--ink-secondary)] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{title}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--muted)]">
          {hint && <span>{hint}</span>}
          <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="grid gap-3 border-t border-[var(--edge)] px-3 py-3">{children}</div>
    </details>
  )
}
