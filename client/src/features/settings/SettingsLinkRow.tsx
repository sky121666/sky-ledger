import type { LucideIcon } from "lucide-react"
import { ChevronRight } from "lucide-react"
import { Link } from "react-router-dom"

export function SettingsLinkRow({ to, Icon, title, hint }: {
  to: string
  Icon: LucideIcon
  title: string
  hint?: string
}) {
  return (
    <Link
      to={to}
      state={{ origin: "/settings", search: "" }}
      className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[var(--radius-slot)] border-t border-[var(--edge)] px-1 py-2 text-left no-underline transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
          <Icon size={16} strokeWidth={1.75} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">{title}</span>
          {hint && <span className="block truncate text-[12px] text-[var(--muted)]">{hint}</span>}
        </span>
      </span>
      <ChevronRight size={15} aria-hidden className="shrink-0 text-[var(--muted)]" />
    </Link>
  )
}
