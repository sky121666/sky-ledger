import { Button, EmptyState } from "@/components/ui"
import type { tabs } from "./api"

export function InventoryEmptyState({
  query,
  tab,
  onClearSearch,
  onAdd,
}: {
  query: string
  tab: keyof typeof tabs
  onClearSearch: () => void
  onAdd: () => void
}) {
  if (query) {
    return (
      <EmptyState
        kind="no-results"
        title={`没有匹配「${query}」的物品`}
        action={
          <Button variant="secondary" size="sm" onClick={onClearSearch}>
            清空搜索
          </Button>
        }
      />
    )
  }
  if (tab === "expiring") {
    return <EmptyState kind="all-done" title="目前没有临期或过期物品" />
  }
  if (tab === "restock") {
    return <EmptyState kind="all-done" title="待买清单已买齐" />
  }
  return (
    <EmptyState
      kind="first-use"
      title={tab === "medicine" ? "家庭药箱暂无药品" : "还没有录入物品"}
      action={
        <Button variant="primary" size="sm" onClick={onAdd}>
          新增物品
        </Button>
      }
    />
  )
}
