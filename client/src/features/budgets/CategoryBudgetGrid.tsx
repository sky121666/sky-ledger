import { useNavigate } from "react-router-dom"
import { Pencil, Plus } from "lucide-react"
import type { CategoryBudget } from "@/types/api"
import { BentoCard, EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, EmptyState } from "@/components/ui"
import { cn } from "@/lib/utils"

const barColorOf = (status: CategoryBudget["status"]) =>
  status === "over" ? "bg-[var(--danger)]" : status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"

export function CategoryBudgetGrid({
  month,
  items,
  onEdit,
  onAdd,
}: {
  month: string
  items: CategoryBudget[]
  onEdit: (item: CategoryBudget) => void
  onAdd: () => void
}) {
  const nav = useNavigate()

  if (items.length === 0) {
    return (
      <BentoCard span={12} title="分类预算">
        <EmptyState
          kind="first-use"
          className="py-8"
          title="暂未设置分类预算"
          description={<span className="text-balance">为高频支出分类设定月度上限，随时掌握剩余额度</span>}
          action={
            <Button variant="secondary" size="sm" onClick={onAdd}>
              添加分类预算
            </Button>
          }
        />
      </BentoCard>
    )
  }

  const showTabletFiller = items.length % 2 !== 0
  const showDesktopFiller = items.length % 3 !== 0
  const fillerVisibility = showTabletFiller && showDesktopFiller
    ? "hidden md:flex"
    : showTabletFiller
      ? "hidden md:max-lg:flex"
      : "hidden lg:flex"

  return (
    <>
      {items.map((item) => {
        const over = item.status === "over"
        const pct = Math.min(100, Math.max(0, item.usage_percent))
        const drill = () => nav(`/ledger?month=${encodeURIComponent(month)}&category_id=${item.category_id}`)
        return (
          <BentoCard
            key={item.id || item.category_id}
            span={4}
            className="cursor-pointer justify-between gap-4 transition-colors [@media(hover:hover)]:hover:border-[var(--edge-strong)]"
          >
            <div role="button" tabIndex={0} onClick={drill} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); drill() } }} className="flex flex-1 flex-col justify-between gap-4 outline-none motion-safe:active:scale-[0.99]">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <EntityIcon name={item.category_icon} color={item.category_color} size="md" />
                  <h2 className="m-0 truncate text-[14.5px] font-semibold text-[var(--ink)]">{item.category_name}</h2>
                  {(over || item.status === "near") && (
                    <Badge tone={over ? "danger" : "warn"}>{over ? "超支" : "预警"}</Badge>
                  )}
                </div>
                <Button
                  variant="soft"
                  size="icon-sm"
                  aria-label={`编辑${item.category_name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onEdit(item)
                  }}
                >
                  <Pencil size={13} />
                </Button>
              </div>

              <div className="min-w-0">
                <div className="text-[11.5px] font-medium text-[var(--muted)]">{over ? "已超出" : "剩余"}</div>
                <MoneyText
                  value={Math.abs(item.remaining_cents)}
                  className={cn(
                    "mt-0.5 block text-[24px] leading-tight font-bold",
                    over ? "text-[var(--danger)]" : "text-[var(--ink)]",
                  )}
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--slot)]" aria-hidden="true">
                  <div
                    className={cn("h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", barColorOf(item.status))}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums text-[var(--muted)]">
                  <span className="truncate">
                    已花 <MoneyText value={item.spent_cents} className="font-medium text-[var(--ink-secondary)]" /> /{" "}
                    <MoneyText value={item.limit_cents} className="font-medium" />
                  </span>
                  <span className={cn("shrink-0 font-semibold", over ? "text-[var(--danger)]" : item.status === "near" ? "text-[var(--warn)]" : "text-[var(--ink-secondary)]")}>
                    {item.usage_percent}%
                  </span>
                </div>
              </div>
            </div>
          </BentoCard>
        )
      })}
      {(showTabletFiller || showDesktopFiller) && (
        <button
          type="button"
          onClick={onAdd}
          className={cn(
            fillerVisibility,
            "col-span-4 md:max-lg:col-span-6 min-h-[172px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] sky-squircle border border-dashed border-[var(--edge-strong)] bg-[var(--slot)]/35 p-5 text-[var(--muted)] transition-colors outline-none motion-safe:active:scale-[0.99] [@media(hover:hover)]:hover:border-[var(--accent)] [@media(hover:hover)]:hover:bg-[var(--slot)]/70 [@media(hover:hover)]:hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
          )}
        >
          <span className="grid size-9 place-items-center rounded-full bg-[var(--slot)]">
            <Plus size={16} />
          </span>
          <span className="text-[13px] font-medium">添加分类预算</span>
        </button>
      )}
    </>
  )
}
