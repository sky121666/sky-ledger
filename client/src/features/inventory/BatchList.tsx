import { useState } from "react"
import { Minus, Plus } from "lucide-react"
import { CleanRow } from "@/components/bento"
import { Badge, Button, Tip, useConfirm } from "@/components/ui"
import { save } from "@/core"
import type { InventoryItem, InventoryBatch, ExpiryStatus } from "@/types/api"
import { batches, markRestock } from "./api"

export function ExpiryBadge({ status }: { status: ExpiryStatus }) {
  if (status === "expired") return <Badge tone="danger">已过期</Badge>
  if (status === "expiring_soon") return <Badge tone="warn">7天临期</Badge>
  return null
}

function DaysCountdown({ days }: { days: number | null }) {
  if (days === null || !Number.isFinite(days)) return null
  if (days < 0) return <Badge tone="danger">过期 {Math.abs(days)} 天</Badge>
  if (days <= 7) return <Badge tone="warn">剩 {days} 天</Badge>
  return <span className="text-[11.5px] font-medium tabular-nums text-[var(--muted)]">剩 {days} 天</span>
}

export function BatchList({ item, edit }: { item: InventoryItem; edit: (batch: InventoryBatch) => void }) {
  const ask = useConfirm()
  const [busy, setBusy] = useState(false)
  async function step(batch: InventoryBatch, delta: number) {
    setBusy(true)
    try {
      const quantity = Math.max(0, batch.quantity + delta)
      const ok = await save(batches + "/" + batch.id, { quantity }, "PATCH")
      if (
        ok &&
        quantity === 0 &&
        item.total_quantity === batch.quantity &&
        !item.needs_restock &&
        (await ask({ title: "库存已归零，加入待买清单？", description: item.name, confirmLabel: "加入待买" }))
      )
        await markRestock(item)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="divide-y divide-[var(--edge)]">
      {item.batches?.map((b) => (
        <div key={b.id} className="flex items-center gap-2 py-1">
          <CleanRow
            className="min-w-0 flex-1 border-0 py-1.5"
            onClick={() => edit(b)}
            title={
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="tabular-nums">{b.expires_on || "无到期日"}</span>
                <DaysCountdown days={b.days_until_expiry} />
              </span>
            }
            sub={[b.opened_on && "开封 " + b.opened_on, b.location].filter(Boolean).join(" · ")}
          />
          <Tip label="减少库存">
            <Button
              variant="soft"
              size="icon-sm"
              className="rounded-full bg-[var(--card)]"
              aria-label="减少"
              disabled={busy || !b.quantity}
              onClick={() => step(b, -1)}
            >
              <Minus size={14} />
            </Button>
          </Tip>
          <span className="min-w-5 text-center text-sm font-semibold tabular-nums">{b.quantity}</span>
          <Tip label="增加库存">
            <Button
              variant="soft"
              size="icon-sm"
              className="rounded-full bg-[var(--card)]"
              aria-label="增加"
              disabled={busy}
              onClick={() => step(b, 1)}
            >
              <Plus size={14} />
            </Button>
          </Tip>
        </div>
      ))}
    </div>
  )
}
