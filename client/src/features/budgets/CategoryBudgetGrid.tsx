import { Pencil, Plus } from "lucide-react"
import type { CategoryBudget } from "@/types/api"
import { BentoCard, EntityIcon, MoneyText, RingGauge, StepCapsules } from "@/components/bento"
import { Button, EmptyState } from "@/components/ui"
import { cn } from "@/lib/utils"

const statusTone = (status: CategoryBudget["status"]): "accent" | "warn" | "danger" =>
  status === "over" ? "danger" : status === "near" ? "warn" : "accent"

const statusText = (status: CategoryBudget["status"]) => {
  if (status === "over") return <span className="text-[11.5px] font-medium text-[var(--danger)]">已超支</span>
  if (status === "near") return <span className="text-[11.5px] font-medium text-[var(--warn)]">接近上限</span>
  return <span className="text-[11.5px] text-[var(--muted)]">剩余充裕</span>
}

export function CategoryBudgetGrid({
  items,
  onEdit,
  onAdd,
}: {
  items: CategoryBudget[]
  onEdit: (item: CategoryBudget) => void
  onAdd: () => void
}) {
  if (items.length === 0) {
    return (
      <BentoCard span={12} title="分类预算">
        <EmptyState
          kind="first-use"
          title="暂未设置分类预算"
          description="为高频支出分类设定月度上限，随时掌握剩余额度"
          action={
            <Button variant="primary" size="sm" onClick={onAdd}>
              添加分类预算
            </Button>
          }
        />
      </BentoCard>
    )
  }

  return (
    <>
      {items.map((item) => {
        const tone = statusTone(item.status)
        const over = item.remaining_cents < 0
        const doneSteps = Math.round(Math.min(100, Math.max(0, item.usage_percent)) / 10)
        return (
          <BentoCard key={item.id || item.category_id} span={4} className="justify-between gap-4">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <EntityIcon name={item.category_icon} size="md" />
                <div className="min-w-0">
                  <h2 className="m-0 truncate text-[14.5px] font-semibold text-[var(--ink)]">{item.category_name}</h2>
                  <div className="mt-0.5">{statusText(item.status)}</div>
                </div>
              </div>
              <RingGauge
                size={46}
                strokeWidth={4.5}
                percent={item.usage_percent}
                tone={tone}
                label={<span className="text-[10.5px] font-bold tabular-nums">{item.usage_percent}%</span>}
              />
            </div>

            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium text-[var(--muted)]">{over ? "超支金额" : "剩余额度"}</div>
                <MoneyText
                  value={Math.abs(item.remaining_cents)}
                  className={cn(
                    "mt-0.5 block text-[23px] leading-tight font-bold",
                    over ? "text-[var(--danger)]" : "text-[var(--ink)]",
                  )}
                />
              </div>
              <Button
                variant="soft"
                size="icon-sm"
                aria-label={`编辑${item.category_name}`}
                onClick={() => onEdit(item)}
              >
                <Pencil size={13} />
              </Button>
            </div>

            <div className="flex flex-col gap-2">
              <StepCapsules total={10} completed={doneSteps} tone={tone} />
              <div className="flex items-baseline justify-between gap-2 text-[12px] text-[var(--muted)]">
                <span className="truncate">
                  已用 <MoneyText value={item.spent_cents} className="font-medium text-[var(--ink-secondary)]" />
                </span>
                <span className="shrink-0">
                  额度 <MoneyText value={item.limit_cents} className="font-medium" />
                </span>
              </div>
            </div>
          </BentoCard>
        )
      })}
      {items.length > 0 && items.length % 3 !== 0 && (
        <button
          type="button"
          onClick={onAdd}
          className="col-span-4 flex min-h-[172px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[20px] border border-dashed border-[var(--edge-strong)] bg-[var(--slot)]/35 p-5 text-[var(--muted)] transition-colors outline-none hover:border-[var(--accent)] hover:bg-[var(--slot)]/70 hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] max-lg:col-span-6 max-md:col-span-12"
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
