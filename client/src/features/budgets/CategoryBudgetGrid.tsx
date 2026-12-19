import { Pencil, PieChart, Plus } from "lucide-react"
import type { CategoryBudget } from "@/types/api"
import { BentoCard, budgetStatusMeta, BudgetTrack, EntityIcon } from "@/components/bento"
import { Badge, Button } from "@/components/ui"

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
        <div className="flex min-h-[168px] flex-col items-center justify-center gap-3 text-center">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--slot)] text-[var(--muted)]">
            <PieChart size={20} />
          </span>
          <p className="m-0 text-[13.5px] text-[var(--muted)]">暂无分类预算</p>
          <Button variant="primary" size="sm" onClick={onAdd}>
            <Plus size={14} />
            添加分类预算
          </Button>
        </div>
      </BentoCard>
    )
  }

  return (
    <>
      {items.map((item) => {
        const meta = budgetStatusMeta[item.status] ?? budgetStatusMeta.unset
        return (
          <BentoCard
            key={item.id || item.category_id}
            span={6}
            title={
              <span className="inline-flex min-w-0 items-center gap-2.5">
                <EntityIcon name={item.category_icon} size="sm" />
                <span className="truncate font-semibold text-[var(--ink)]">{item.category_name}</span>
              </span>
            }
            action={
              <>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                <Button variant="ghost" size="sm" onClick={() => onEdit(item)}>
                  <Pencil size={13} />
                  编辑
                </Button>
              </>
            }
          >
            <BudgetTrack data={item} />
          </BentoCard>
        )
      })}
    </>
  )
}
