import { useApp } from "@/core"
import { cents } from "@/lib/utils"
import type { Category } from "@/types/api"
import type { Part } from "./draft"

export function Allocation({ parts, categories, total }: { parts: Part[]; categories: Category[]; total: number }) {
  const hidden = useApp().prefs.hide_amounts
  const segments = parts.flatMap((part, i) => {
    let amount: number
    try { amount = cents(part.amount) } catch { return [] }
    if (amount <= 0) return []
    const label = categories.find((c) => String(c.id) === part.category)?.name || `第 ${i + 1} 项`
    return [{ label, amount, opacity: 1 - (i % 5) * 0.16, i }]
  })
  return <div className="min-w-0">
    <div aria-hidden className="flex h-3 overflow-hidden rounded-[var(--radius-slot)] bg-[var(--slot-hover)]">
      {!hidden && segments.map(({ amount, opacity, i }) =>
        <span key={i} className="bg-[var(--accent)]" style={{ width: amount / total * 100 + "%", opacity }} />)}
    </div>
    {!hidden && !!segments.length && <div className="mt-2 flex flex-wrap gap-2 text-xs text-[var(--muted)]">
      {segments.map(({ label, opacity, i }) => <span key={i} className="flex min-w-0 items-center gap-1 break-all">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--accent)]" style={{ opacity }} />{label}
      </span>)}
    </div>}
  </div>
}
