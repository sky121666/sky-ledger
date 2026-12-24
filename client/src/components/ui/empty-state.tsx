import type { ReactNode } from "react"
import { CircleCheck, CircleAlert, Inbox, SearchX, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const icons = { "first-use": Inbox, "no-results": SearchX, "all-done": CircleCheck, failed: CircleAlert }

interface EmptyStateProps {
  kind?: keyof typeof icons
  size?: "page" | "card" | "row" | "menu"
  icon?: LucideIcon
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  secondaryAction?: ReactNode
  className?: string
}

export function EmptyState({
  kind = "first-use", size = "page", icon: Icon = icons[kind], title, description, action, secondaryAction, className,
}: EmptyStateProps) {
  const page = size === "page"
  const announce = kind === "no-results"
  if (size === "menu") return (
    <div role={announce ? "status" : undefined} aria-live={announce ? "polite" : undefined}
      className={cn("truncate px-3 py-2 text-[13px] text-[var(--muted)]", className)}>{title}</div>
  )
  return (
    <div
      role={announce ? "status" : undefined}
      aria-live={announce ? "polite" : undefined}
      className={cn("flex min-w-0 items-center", page ? "bento-card-anim flex-col gap-3 px-4 py-12 text-center"
        : size === "card" ? "flex-wrap justify-center gap-2.5 py-5" : "min-h-10 gap-2 py-2", className)}
    >
      {size !== "row" && <span
        className={cn("grid shrink-0 place-items-center rounded-[var(--radius-slot)] bg-[var(--slot)] text-[var(--muted)]", page ? "size-12" : "size-8")}
      >
        <Icon aria-hidden size={page ? 24 : 16} />
      </span>}
      <div className={cn("font-medium text-[var(--ink-secondary)]", page ? "text-base" : "truncate text-[13px]")}>{title}</div>
      {page && description && <div className="max-w-sm text-sm text-[var(--muted)]">{description}</div>}
      {(action || secondaryAction) && (
        <div className={cn("flex items-center gap-2", page ? "mt-1 flex-wrap justify-center" : "shrink-0")}>
          {action}{secondaryAction}
        </div>
      )}
    </div>
  )
}
