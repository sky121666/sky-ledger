import type { CSSProperties } from "react"
import { Link } from "react-router-dom"
import { Check, ChevronRight, Minus, Pin, Plus } from "lucide-react"
import type { CategoryTone } from "@/components/bento"
import { hapticTap } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import { searchTarget, type ToolEntry } from "./catalog"
import { prefetchTool } from "./ToolSlotView"

const GROUP_TONES: Record<string, CategoryTone> = {
  "查账报表": "blue",
  "快捷记账": "indigo",
  "借贷往来": "rose",
  "资产储蓄": "emerald",
  "账目整理": "amber",
  "账本安全": "purple",
}

function groupIconStyle(group: string): CSSProperties {
  const tone = GROUP_TONES[group] ?? "neutral"
  return { "--icon-tint": `var(--tone-${tone})`, "--icon-bg": `var(--tone-${tone}-bg)` } as CSSProperties
}

const SHORT_LABELS: Partial<Record<ToolEntry["key"], string>> = {
  shopping: "小票识别",
  webhooks: "快捷指令",
  catalog: "分类标签",
  rules: "分类规则",
  sharing: "报销分摊",
  fx: "外币汇率",
  books: "账本成员",
  notifications: "消息通知",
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
  item, query, pinned = false, editAction, onEditAction, atLimit = false, hintPrefix = "hint",
}: ToolTileProps) {
  const { Icon, key, label, hint } = item
  const shortLabel = SHORT_LABELS[key] ?? label
  const hintId = `${hintPrefix}-${key}`
  const isEditing = editAction !== undefined
  const tileClass = cn(
    "relative flex min-w-0 flex-col items-center justify-center rounded-[12px] px-1 py-1.5 text-center no-underline outline-none transition-[background-color,scale,opacity] duration-150",
    "[@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)]/50 motion-safe:active:scale-[0.94] focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
    "md:flex-row md:items-center md:justify-start md:gap-3 md:rounded-[var(--radius-slot)] md:px-3 md:py-2 md:text-left md:active:bg-[var(--slot)] md:active:scale-[0.99]",
    editAction === "add" && atLimit && "opacity-50",
  )

  const badgeTone = editAction === "remove"
    ? "bg-[var(--danger)] text-white ring-2 ring-[var(--card)]"
    : editAction === "pinned"
      ? "bg-[var(--accent)] text-[var(--on)] ring-2 ring-[var(--card)]"
      : editAction === "add"
        ? "bg-[var(--card)] text-[var(--accent-ink)] ring-1 ring-[var(--accent)]/45"
        : ""
  const badgeIcon = editAction === "remove"
    ? <Minus size={10} strokeWidth={2.5} />
    : editAction === "pinned"
      ? <Check size={9.5} strokeWidth={2.6} />
      : editAction === "add"
        ? <Plus size={10} strokeWidth={2.5} />
        : null

  const inner = (
    <>
      <span
        style={groupIconStyle(item.group)}
        className="entity-icon relative grid shrink-0 place-items-center max-md:size-7 max-md:rounded-none max-md:bg-transparent! max-md:shadow-none! md:size-9 md:rounded-[var(--radius-slot)]"
      >
        <Icon size={23} strokeWidth={1.75} aria-hidden className="size-[23px] md:size-[18px]" />
        {badgeIcon && (
          <span
            aria-hidden
            className={cn(
              "absolute -top-1 -right-2 grid size-4 place-items-center rounded-full md:-right-1 md:size-[18px]",
              badgeTone,
            )}
          >
            {badgeIcon}
          </span>
        )}
      </span>
      <span className="mt-1.5 w-full min-w-0 md:mt-0 md:flex-1">
        <span className="block truncate text-[11.5px] font-medium leading-[1.35] text-[var(--ink)] md:hidden">{shortLabel}</span>
        <span className="hidden truncate text-[13.5px] font-semibold text-[var(--ink)] md:block">{label}</span>
        <span id={hintId} className="mt-0.5 hidden truncate text-[12px] text-[var(--muted)] md:block">{hint}</span>
      </span>
      {!isEditing && pinned && (
        <span
          aria-hidden
          data-pinned-indicator="true"
          className="pointer-events-none grid size-5 shrink-0 place-items-center rounded-full text-[var(--accent-ink)]/70 max-md:absolute max-md:top-1 max-md:right-1 md:self-center"
        >
          <Pin size={12} strokeWidth={1.75} />
        </span>
      )}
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
      onPointerEnter={() => prefetchTool(item)}
      onFocus={() => prefetchTool(item)}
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
      onPointerEnter={() => prefetchTool(item)}
      onFocus={() => prefetchTool(item)}
      onClick={() => hapticTap("light")}
      className="flex items-center gap-3 rounded-[var(--radius-slot)] px-3 py-2.5 no-underline outline-none transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
      <span
        style={groupIconStyle(item.group)}
        className="entity-icon grid size-9 shrink-0 place-items-center rounded-[var(--radius-slot)]"
      >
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
