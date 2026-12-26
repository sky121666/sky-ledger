import {
  ArrowUpRight,
  CalendarClock,
  CalendarPlus,
  Check,
  CircleAlert,
  Clock,
  Pill,
  Repeat,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react"
import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { notify, useApp } from "@/core"
import { useItemImage } from "@/features/inventory"
import type { useProactiveDigest } from "./proactiveDigest"

type ProactiveItem = ReturnType<typeof useProactiveDigest>["items"][number]

interface Props {
  digest: ReturnType<typeof useProactiveDigest>
  month: string
  onNavigate?: () => void
}

function itemVisual(item: ProactiveItem) {
  if (item.title.includes("药品")) {
    return { Icon: Pill, badge: "bg-[var(--danger-soft)] text-[var(--danger)]" }
  }
  if (item.kind === "over_budget" || item.title.includes("预算")) {
    return { Icon: CircleAlert, badge: "bg-[var(--danger-soft)] text-[var(--danger)]" }
  }
  if (item.kind === "expiring" || item.title.includes("已过期") || item.title.includes("临期")) {
    const expired = item.title.includes("已过期")
    return {
      Icon: CalendarClock,
      badge: expired ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--warn-soft)] text-[var(--warn)]",
    }
  }
  if (item.kind === "subscription" || item.title.includes("订阅")) {
    return { Icon: Repeat, badge: "bg-[var(--accent-soft)] text-[var(--accent-ink)]" }
  }
  if (item.kind === "rules" || item.title.includes("归类")) {
    return { Icon: Sparkles, badge: "bg-[var(--accent-soft)] text-[var(--accent-ink)]" }
  }
  return { Icon: TrendingUp, badge: "bg-[var(--warn-soft)] text-[var(--warn)]" }
}

function actionIcon(item: ProactiveItem) {
  if (item.kind === "expiring" || item.actionLabel.includes("延后")) return Clock
  if (item.kind === "subscription" || item.actionLabel.includes("订阅")) return CalendarPlus
  if (item.kind === "rules" || item.actionLabel.includes("归类")) return Sparkles
  return Check
}

function ItemThumb({ item }: { item: ProactiveItem }) {
  const imgSrc = useItemImage(
    item.kind === "expiring" ? item.id : undefined,
    item.kind === "expiring" ? item.imageUrl : undefined,
  )
  const { Icon, badge } = itemVisual(item)
  if (imgSrc) {
    return (
      <span className="size-8 shrink-0 overflow-hidden rounded-[9px] bg-[var(--slot)] ring-1 ring-black/8">
        <img src={imgSrc} alt={item.sub} loading="lazy" className="h-full w-full object-cover" />
      </span>
    )
  }
  return (
    <span className={`grid size-8 shrink-0 place-items-center rounded-[9px] ${badge}`} aria-hidden="true">
      <Icon size={15} strokeWidth={1.75} />
    </span>
  )
}

export function AiProactivePanel({ digest, month, onNavigate }: Props) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <section aria-label="AI 整理建议" className="flex min-w-0 flex-col gap-2 text-[13px]">
      {digest.items.map((item) => {
        const ActionIcon = actionIcon(item)
        const isDanger = item.kind === "over_budget" || item.title.includes("已过期")
        return (
          <article
            key={item.key}
            className="group flex items-center gap-2.5 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] px-3 py-2.5 transition-colors hover:border-[var(--edge-strong)]"
          >
            <ItemThumb item={item} />

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5">
                <span className="truncate text-[13px] font-medium text-[var(--ink)]">{item.title}</span>
                {item.amountCents !== undefined && (
                  <MoneyText
                    value={item.amountCents}
                    className={`shrink-0 text-[13px] font-semibold tabular-nums ${isDanger ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
                  />
                )}
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]">
                {hidden ? `${month} · 已隐藏` : item.sub}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {"href" in item ? (
                <>
                  <Link
                    to={item.href}
                    aria-label="查看"
                    title="查看"
                    onClick={onNavigate}
                    className="grid size-7 place-items-center rounded-[var(--radius-chip)] text-[var(--muted)] no-underline transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]"
                  >
                    <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden />
                  </Link>
                  <button
                    type="button"
                    aria-label="已核对"
                    title="已核对"
                    onClick={() => {
                      digest.dismiss(item.key)
                      notify("已确认核对")
                    }}
                    className="grid size-7 cursor-pointer place-items-center rounded-[var(--radius-chip)] border-0 bg-[var(--accent-soft)] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--on)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <Check size={14} strokeWidth={2.2} aria-hidden />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label={item.actionLabel}
                    title={item.actionLabel}
                    disabled={!!digest.busyKey}
                    onClick={() => void digest.runAction(item)}
                    className="grid size-7 cursor-pointer place-items-center rounded-[var(--radius-chip)] border-0 bg-[var(--slot)] text-[var(--ink-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <ActionIcon size={14} strokeWidth={1.75} aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label="忽略此条建议"
                    title="忽略"
                    disabled={digest.busyKey === item.key}
                    onClick={() => digest.dismiss(item.key)}
                    className="grid size-7 cursor-pointer place-items-center rounded-[var(--radius-chip)] border-0 bg-transparent text-[var(--muted)] opacity-55 transition-opacity hover:bg-[var(--slot)] hover:text-[var(--ink)] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <X size={13} strokeWidth={1.75} aria-hidden />
                  </button>
                </>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}
