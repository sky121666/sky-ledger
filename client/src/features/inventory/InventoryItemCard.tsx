import { useRef, useState, type CSSProperties } from "react"
import { Clock } from "lucide-react"
import { BentoCard, EntityIcon } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { cn, save, useApp } from "@/core"
import type { InventoryItem } from "@/types/api"
import { items, markRestock, type EditorState } from "./api"
import { BatchList, ExpiryBadge } from "./BatchList"
import { useItemImage } from "./useItemImage"
import { InventoryLightbox } from "./InventoryLightbox"

function resolveInventoryIcon(item: InventoryItem): string {
  if (item.is_medicine) return "pill"
  if (item.category.includes("食") || item.category.includes("厨")) return "utensils"
  return "shopping-bag"
}

export function InventoryItemCard({ item, open }: { item: InventoryItem; open: (state: EditorState) => void }) {
  const { prefs } = useApp()
  const [zoom, setZoom] = useState("")
  const card = useRef<HTMLDivElement>(null)
  const style = prefs.inventory_card_style || "ambient"
  const bgOpacity = Math.min(34, Math.max(8, prefs.inventory_bg_opacity || 20)) / 100
  const imgSrc = useItemImage(item.id, item.image_url, card)
  const hasPhoto = Boolean(imgSrc)
  const showAmbient = hasPhoto && style === "ambient"
  const showCover = hasPhoto && style === "cover"
  const showThumb = hasPhoto && (style === "ambient" || style === "thumb")
  const showStatus =
    item.urgency_status === "expired" ||
    item.urgency_status === "expiring_soon" ||
    item.needs_restock

  return (
    <>
      <BentoCard span="auto" className="relative col-span-12 flex flex-col overflow-hidden lg:col-span-6 xl:col-span-4">
        {showAmbient && (
          <div className="inv-ambient-wrap" aria-hidden="true">
            <img
              src={imgSrc}
              alt=""
              loading="lazy"
              className="inv-ambient-img"
              style={{ "--inv-bg-opacity": String(bgOpacity) } as CSSProperties}
            />
          </div>
        )}

        {showCover && (
          <button
            type="button"
            onClick={() => setZoom(imgSrc)}
            aria-label={`查看${item.name}大图`}
            className="relative z-[1] -mx-5 -mt-5 mb-3 h-[96px] cursor-zoom-in overflow-hidden border-b border-[var(--edge)] bg-[var(--slot)] p-0 max-md:-mx-4 max-md:-mt-4 max-md:mb-2.5"
          >
            <img src={imgSrc} alt={item.name} loading="lazy" className="inv-cover-img h-full w-full object-cover object-center transition-transform duration-300 [@media(hover:hover)]:hover:scale-[1.03]" />
          </button>
        )}

        <div ref={card} className="relative z-[1] flex flex-1 flex-col">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2.5">
              {showThumb ? (
                <button
                  type="button"
                  onClick={() => setZoom(imgSrc)}
                  aria-label={`查看${item.name}大图`}
                  className={cn(
                    "shrink-0 cursor-zoom-in overflow-hidden border border-[var(--edge-strong)] bg-[var(--slot)] p-0 shadow-[0_2px_6px_rgba(0,0,0,0.06)] transition-transform duration-150 [@media(hover:hover)]:hover:scale-105",
                    style === "thumb" ? "h-12 w-12 rounded-[13px]" : "h-[42px] w-[42px] rounded-[12px]",
                  )}
                >
                  <img src={imgSrc} alt={item.name} loading="lazy" className="inv-thumb-img h-full w-full object-cover" />
                </button>
              ) : (
                <EntityIcon name={resolveInventoryIcon(item)} size="md" />
              )}
              <span className="min-w-0">
                <span className="block truncate text-[14.5px] font-semibold text-[var(--ink)]">{item.name}</span>
                {item.category && (
                  <span className="block truncate text-[11.5px] font-normal text-[var(--muted)]">{item.category}</span>
                )}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Badge tone="neutral" className="font-semibold tabular-nums">
                {item.total_quantity} {item.unit}
              </Badge>
              <Button size="sm" variant="ghost" onClick={() => open({ mode: "编辑物品", item })}>
                编辑
              </Button>
            </div>
          </div>

          {showStatus && (
            <div className="flex flex-wrap gap-1.5">
              <ExpiryBadge status={item.urgency_status} />
              {item.needs_restock && <Badge tone="accent">待买</Badge>}
            </div>
          )}

          <div className="mt-auto flex flex-col gap-3 pt-2.5">
            {item.batches && item.batches.length > 0 && (
              <div className="rounded-[var(--radius-slot)] bg-[var(--slot)]/80 px-2.5 py-1">
                <BatchList item={item} edit={(batch) => open({ mode: "编辑批次", batch })} />
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => open({ mode: "补货", item })}>
                补货
              </Button>
              {showStatus && (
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
          </div>
        </div>
      </BentoCard>

      {hasPhoto && zoom === imgSrc && <InventoryLightbox item={item} src={imgSrc} onClose={() => setZoom("")} />}
    </>
  )
}
