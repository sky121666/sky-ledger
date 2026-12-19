import { Clock } from "lucide-react"
import { BentoCard, EntityIcon } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { save } from "@/core"
import type { InventoryItem } from "@/types/api"
import { items, markRestock, type EditorState } from "./api"
import { BatchList, ExpiryBadge } from "./BatchList"

function resolveInventoryIcon(item: InventoryItem): string {
  if (item.is_medicine) return "pill"
  if (item.category.includes("食") || item.category.includes("厨")) return "utensils"
  return "shopping-bag"
}

export function InventoryItemCard({ item, open }: { item: InventoryItem; open: (state: EditorState) => void }) {
  const showSnooze =
    item.urgency_status === "expired" ||
    item.urgency_status === "expiring_soon" ||
    item.needs_restock
  return (
    <BentoCard
      span={6}
      className="flex flex-col"
      title={
        <span className="flex min-w-0 items-center gap-2.5">
          <EntityIcon name={resolveInventoryIcon(item)} size="md" />
          <span className="min-w-0">
            <span className="block truncate font-semibold text-[var(--ink)]">{item.name}</span>
            {item.category && (
              <span className="block truncate text-[11.5px] font-normal text-[var(--muted)]">{item.category}</span>
            )}
          </span>
        </span>
      }
      action={
        <div className="flex items-center gap-1.5">
          <Badge tone="neutral" className="font-semibold tabular-nums">
            {item.total_quantity} {item.unit}
          </Badge>
          <Button size="sm" variant="ghost" onClick={() => open({ mode: "编辑物品", item })}>
            编辑
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {item.is_medicine && <Badge>药箱</Badge>}
        <ExpiryBadge status={item.urgency_status} />
        {item.needs_restock && <Badge tone="accent">待买</Badge>}
        {item.barcode && <Badge className="max-w-full truncate font-mono">{item.barcode}</Badge>}
      </div>
      {item.batches && item.batches.length > 0 && (
        <div className="mt-3 rounded-2xl bg-[var(--slot)]/65 px-3 py-1.5">
          <BatchList item={item} edit={(batch) => open({ mode: "编辑批次", batch })} />
        </div>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button variant="secondary" size="sm" onClick={() => open({ mode: "补货", item })}>
          补货
        </Button>
        {showSnooze && (
          <Button variant="soft" size="sm" onClick={() => save(items + "/" + item.id + "/snooze", { hours: 24 })}>
            <Clock size={14} />
            24h 稍后
          </Button>
        )}
        {!item.needs_restock && (
          <Button variant="ghost" size="sm" onClick={() => markRestock(item)}>
            待买
          </Button>
        )}
      </div>
    </BentoCard>
  )
}
