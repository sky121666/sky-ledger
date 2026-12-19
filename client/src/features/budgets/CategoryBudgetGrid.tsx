import { Pencil } from "lucide-react"
import type { CategoryBudget } from "@/types/api"
import { BentoCard, budgetStatusMeta, BudgetTrack, EntityIcon } from "@/components/bento"
import { Badge, Button, EmptyState } from "@/components/ui"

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
