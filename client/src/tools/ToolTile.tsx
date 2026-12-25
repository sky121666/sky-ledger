import { Link } from "react-router-dom"
import { Check, ChevronRight, Minus, Pin, Plus } from "lucide-react"
import { hapticTap } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { searchTarget, type ToolEntry } from "./catalog"

const SHORT_LABELS: Partial<Record<ToolEntry["key"], string>> = {
  shopping: "小票识别",
  rules: "分类规则",
  sharing: "报销分摊",
  fx: "外币汇率",
  books: "账本成员",
}

type EditAction = "remove" | "pinned" | "add"

interface ToolTileProps {
  item: ToolEntry
  query: string
  featured?: boolean
  pinned?: boolean
  editAction?: EditAction
  onEditAction?: () => void
  atLimit?: boolean
  hintPrefix?: string
}

export function ToolTile({
  item, query, featured = false, pinned = false, editAction, onEditAction, atLimit = false, hintPrefix = "hint",
}: ToolTileProps) {
  const { Icon, key, label, hint } = item
  const shortLabel = SHORT_LABELS[key] ?? label
  const hintId = `${hintPrefix}-${key}`
  const isEditing = editAction !== undefined
  const tileClass = cn(
    "flex min-w-0 flex-col items-center rounded-[var(--radius-slot)] px-1 py-2 text-center no-underline outline-none transition-[background-color,scale,opacity] duration-150 [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] motion-safe:active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:flex-row md:items-center md:gap-3 md:px-3 md:py-2.5 md:text-left md:active:scale-[0.99]",
    editAction === "add" && atLimit && "opacity-50",
  )

  const iconBadge = editAction === "remove" ? (
    <span aria-hidden className="absolute -top-1 -right-1 grid size-[18px] place-items-center rounded-full bg-[var(--danger)] text-white ring-2 ring-[var(--card)]">
      <Minus size={11} strokeWidth={2.5} />
    </span>
  ) : editAction === "pinned" ? (
    <span aria-hidden className="absolute -top-1 -right-1 grid size-[18px] place-items-center rounded-full bg-[var(--accent)] text-[var(--on)] ring-2 ring-[var(--card)]">
      <Check size={10} strokeWidth={2.6} />
    </span>
  ) : editAction === "add" ? (
    <span aria-hidden className="absolute -top-1 -right-1 grid size-[18px] place-items-center rounded-full bg-[var(--card)] text-[var(--accent-ink)] ring-1 ring-[var(--accent)]/45">
      <Plus size={10} strokeWidth={2.5} />
    </span>
  ) : !featured && pinned ? (
    <span aria-hidden className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-[var(--accent)] text-[var(--on)] ring-2 ring-[var(--card)]">
      <Pin size={9} strokeWidth={2.3} />
    </span>
  ) : null

  const inner = (
    <>
      <span className={cn("relative grid size-11 shrink-0 place-items-center rounded-[13px] md:size-9 md:rounded-[var(--radius-slot)]",
        featured ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]" : "bg-[var(--slot)] text-[var(--ink-secondary)]")}>
        <Icon size={20} strokeWidth={1.75} aria-hidden className="md:size-[18px]" />
        {iconBadge}
      </span>
      <span className="mt-1.5 w-full min-w-0 md:mt-0 md:flex-1">
        <span className="block truncate text-[11.5px] font-medium leading-[1.35] text-[var(--ink)] md:hidden">{shortLabel}</span>
        <span className="hidden truncate text-[13.5px] font-semibold text-[var(--ink)] md:block">{label}</span>
        <span id={hintId} className="mt-0.5 hidden truncate text-[12px] text-[var(--muted)] md:block">{hint}</span>
      </span>
    </>
  )

  if (isEditing) {
    const actionLabel = editAction === "remove" ? `从常用移除 ${label}` : editAction === "pinned" ? `取消固定 ${label}` : `添加到常用 ${label}`
    return (
      <button
        type="button"
        onClick={onEditAction}
        aria-label={actionLabel}
        aria-pressed={editAction === "pinned" ? true : editAction === "add" ? false : undefined}
        aria-describedby={hintId}
        className={cn(tileClass, "cursor-pointer border-0 bg-transparent")}
      >
        {inner}
      </button>
    )
  }

  return (
    <Link
      to={searchTarget(item, query)}
      aria-label={label}
      aria-describedby={hintId}
      data-pinned={pinned ? "true" : undefined}
      onClick={() => hapticTap("light")}
      className={tileClass}
    >
      {inner}
    </Link>
  )
}

export function SearchToolRow({ item, query }: { item: ToolEntry; query: string }) {
  const { Icon, key, label, hint } = item
  return (
    <Link to={searchTarget(item, query)} aria-label={label} aria-describedby={`hint-${key}`}
      onClick={() => hapticTap("light")}
      className="flex items-center gap-3 rounded-[var(--radius-slot)] px-3 py-2.5 no-underline outline-none transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
      <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-slot)] bg-[var(--slot)] text-[var(--ink-secondary)]">
        <Icon size={18} strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-[var(--ink)]">{label}</span>
        <span id={`hint-${key}`} className="mt-0.5 block text-[12px] text-[var(--muted)]">{hint}</span>
      </span>
      <ChevronRight className="shrink-0 text-[var(--muted)]" size={15} aria-hidden />
    </Link>
  )
}
