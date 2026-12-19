import { Clock } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { save } from "@/core"
import type { InventoryItem } from "@/types/api"
import { items, markRestock, type EditorState } from "./api"
import { BatchList, ExpiryBadge } from "./BatchList"

export function InventoryItemCard({ item, open }: { item: InventoryItem; open: (state: EditorState) => void }) {
  return (
    <BentoCard
      span={6}
      className="flex flex-col"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all">{item.name}</span>
          <Badge>
            {item.total_quantity}
            {item.unit}
          </Badge>
        </span>
      }
      action={
        <Button size="sm" variant="ghost" onClick={() => open({ mode: "编辑物品", item })}>
          编辑
        </Button>
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {item.is_medicine && <Badge>药箱</Badge>}
        {item.category && <Badge>{item.category}</Badge>}
        <ExpiryBadge status={item.urgency_status} />
        {item.needs_restock && <Badge tone="accent">待买</Badge>}
        {item.barcode && <Badge className="max-w-full truncate font-mono">{item.barcode}</Badge>}
      </div>
      <BatchList item={item} edit={(batch) => open({ mode: "编辑批次", batch })} />
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button variant="primary" onClick={() => open({ mode: "补货", item })}>
          补货
        </Button>
        <Button variant="soft" onClick={() => save(items + "/" + item.id + "/snooze", { hours: 24 })}>
          <Clock size={15} />
          24h 稍后
        </Button>
        {!item.needs_restock && (
          <Button variant="ghost" onClick={() => markRestock(item)}>
            待买
          </Button>
        )}
      </div>
    </BentoCard>
  )
}
