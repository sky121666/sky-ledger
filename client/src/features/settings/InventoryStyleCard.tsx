import { useState, type CSSProperties } from "react"
import { useApp } from "@/core"
import type { InventoryCardStyle } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, SegmentedControl } from "@/components/ui"
import { cn } from "@/lib/utils"

const STYLE_ITEMS: Record<InventoryCardStyle, string> = {
  ambient: "微氛围",
  thumb: "仅缩略图",
  cover: "顶部封面",
}

const SAMPLE_SVG =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">` +
      `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f6efe8"/><stop offset="100%" stop-color="#e9dfd3"/></linearGradient>` +
      `<linearGradient id="box" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f27d72"/><stop offset="100%" stop-color="#e0524d"/></linearGradient></defs>` +
      `<rect width="240" height="240" fill="url(#bg)"/>` +
      `<ellipse cx="122" cy="190" rx="74" ry="14" fill="#c7b5a3" opacity="0.45"/>` +
      `<rect x="44" y="54" width="152" height="128" rx="16" fill="#fff"/>` +
      `<rect x="44" y="54" width="152" height="46" rx="16" fill="url(#box)"/>` +
      `<rect x="44" y="84" width="152" height="16" fill="url(#box)"/>` +
      `<rect x="64" y="116" width="84" height="12" rx="6" fill="#2c2926" opacity="0.82"/>` +
      `<rect x="64" y="138" width="56" height="8" rx="4" fill="#8b837b" opacity="0.5"/>` +
      `<circle cx="170" cy="144" r="14" fill="#0d8a63" opacity="0.88"/>` +
      `<rect x="163" y="142" width="14" height="4" rx="2" fill="#fff"/>` +
      `<rect x="168" y="137" width="4" height="14" rx="2" fill="#fff"/>` +
    `</svg>`,
  )

export function InventoryStyleCard() {
  const { prefs, update } = useApp()
  const style = prefs.inventory_card_style || "ambient"
  const savedOpacity = prefs.inventory_bg_opacity || 20
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null)
  const opacity = draftOpacity ?? savedOpacity

  function commitOpacity(next: number) {
    setDraftOpacity(null)
    if (next !== savedOpacity) update({ inventory_bg_opacity: next })
  }

  return (
    <BentoCard title="物品卡片样式">
      <div className="flex flex-col">
        <CleanRow title="图片呈现" sub="已上传图片的物品与药品默认显示方式">
          <SegmentedControl<InventoryCardStyle>
            value={style}
            items={STYLE_ITEMS}
            onChange={(inventory_card_style) => update({ inventory_card_style })}
          />
        </CleanRow>

        {style === "ambient" && (
          <CleanRow title="底图浓度" sub="控制右侧淡出背景的显隐程度">
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={8}
                max={34}
                step={1}
                aria-label="底图浓度"
                value={opacity}
                onChange={(e) => setDraftOpacity(Number(e.currentTarget.value))}
                onPointerUp={(e) => commitOpacity(Number(e.currentTarget.value))}
                onKeyUp={(e) => commitOpacity(Number(e.currentTarget.value))}
                onBlur={(e) => commitOpacity(Number(e.currentTarget.value))}
                className="w-28 cursor-pointer accent-[var(--accent)]"
              />
              <span className="w-9 text-right text-[12.5px] font-semibold tabular-nums text-[var(--ink)]">
                {opacity}%
              </span>
            </div>
          </CleanRow>
        )}

        <div className="mt-3 rounded-2xl border border-[var(--edge)] bg-[var(--bg)] p-3.5">
          <div className="mb-2 text-[11.5px] font-medium text-[var(--muted)]">实时预览</div>
          <div className="relative overflow-hidden rounded-[18px] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)]">
            {style === "ambient" && (
              <div className="inv-ambient-wrap" aria-hidden="true">
                <img
                  src={SAMPLE_SVG}
                  alt=""
                  className="inv-ambient-img"
                  style={{ "--inv-bg-opacity": String(opacity / 100) } as CSSProperties}
                />
              </div>
            )}
            {style === "cover" && (
              <div className="relative z-[1] -mx-4 -mt-4 mb-3 h-[76px] overflow-hidden border-b border-[var(--edge)] bg-[var(--slot)]">
                <img src={SAMPLE_SVG} alt="示例封面" className="inv-cover-img h-full w-full object-cover" />
              </div>
            )}
            <div className="relative z-[1] flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {style !== "cover" && (
                  <img
                    src={SAMPLE_SVG}
                    alt="示例缩略图"
                    className={cn(
                      "inv-thumb-img shrink-0 border border-[var(--edge-strong)] object-cover shadow-[0_2px_6px_rgba(0,0,0,0.06)]",
                      style === "thumb" ? "h-12 w-12 rounded-[13px]" : "h-10 w-10 rounded-[11px]",
                    )}
                  />
                )}
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-[var(--ink)]">蒙脱石散</div>
                  <div className="truncate text-[11.5px] text-[var(--muted)]">常备药 · 2027-07-28 到期</div>
                </div>
              </div>
              <Badge tone="neutral" className="shrink-0 tabular-nums">2 盒</Badge>
            </div>
          </div>
        </div>
      </div>
    </BentoCard>
  )
}
