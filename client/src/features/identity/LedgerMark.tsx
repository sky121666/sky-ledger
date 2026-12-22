import { BrandIconGlyph } from "@/components/bento"
import { readBrandIcon } from "@/lib/bootCache"

export function LedgerMark({ icon }: { icon?: string }) {
  const resolved = icon ?? readBrandIcon()
  const isCustom = resolved.startsWith("data:image/")
  return (
    <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[14px] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-key)] sky-squircle">
      {resolved === "bento" ? (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3.5" width="18" height="17" rx="5.5" stroke="var(--ink)" strokeWidth="1.75" />
          <path d="M9.5 3.5v17M9.5 12H21" stroke="var(--ink)" strokeWidth="1.75" />
          <circle cx="15.25" cy="7.75" r="1.35" fill="var(--accent)" />
        </svg>
      ) : (
        <BrandIconGlyph
          icon={resolved}
          size={isCustom ? 48 : 22}
          framed={false}
          className={isCustom ? "size-full" : "text-[var(--ink)]"}
        />
      )}
    </div>
  )
}
