import { Badge, Button, ResponsiveModal } from "@/components/ui"
import type { InventoryItem } from "@/types/api"
import { ExpiryBadge } from "./BatchList"
import { resolveItemImageSrc } from "./imageUtils"

export function InventoryLightbox({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const src = resolveItemImageSrc(item.image_url)
  const meta = [item.category, `${item.total_quantity} ${item.unit}`, item.earliest_expiry ? `${item.earliest_expiry} 到期` : ""]
    .filter(Boolean)
    .join(" · ")
  return (
    <ResponsiveModal title={item.name} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="overflow-hidden rounded-2xl border border-[var(--edge)] bg-[var(--slot)]">
          <img src={src} alt={item.name} className="inv-thumb-img max-h-[62vh] w-full object-contain" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            {meta && <div className="truncate text-[12.5px] text-[var(--muted)]">{meta}</div>}
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {item.is_medicine && <Badge>药箱</Badge>}
              <ExpiryBadge status={item.urgency_status} />
              {item.barcode && <Badge className="font-mono">{item.barcode}</Badge>}
            </div>
          </div>
          <Button variant="soft" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  )
}
