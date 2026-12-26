import { AlertTriangle, ArrowUpRight, Check, Package, Receipt, Repeat, X } from "lucide-react"
import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { Button } from "@/components/ui"
import { notify, useApp } from "@/core"
import type { useProactiveDigest } from "./proactiveDigest"

type ProactiveItem = ReturnType<typeof useProactiveDigest>["items"][number]

interface Props {
  digest: ReturnType<typeof useProactiveDigest>
  month: string
  onNavigate?: () => void
}

function itemVisual(item: ProactiveItem) {
  if (item.kind === "over_budget" || item.title.includes("已过期")) {
    return { Icon: item.title.includes("已过期") ? Package : AlertTriangle, badge: "bg-[var(--danger-soft)] text-[var(--danger)]" }
  }
  if (item.kind === "expiring" || item.title.includes("临期")) {
    return { Icon: Package, badge: "bg-[var(--warn-soft)] text-[var(--warn)]" }
  }
  if (item.kind === "subscription" || item.title.includes("订阅")) {
    return { Icon: Repeat, badge: "bg-[var(--accent-soft)] text-[var(--accent-ink)]" }
  }
  return { Icon: Receipt, badge: "bg-[var(--warn-soft)] text-[var(--warn)]" }
}

export function AiProactivePanel({ digest, month, onNavigate }: Props) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <section aria-label="AI 整理建议" className="flex min-w-0 flex-col gap-2.5 text-[13px]">
      {digest.items.map((item) => {
        const { Icon, badge } = itemVisual(item)
        const isDanger = item.kind === "over_budget" || item.title.includes("已过期")
        return (
          <article
            key={item.key}
            className="group rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-[var(--edge-strong)]"
          >
            <div className="flex items-start gap-2.5">
              <span className={`grid size-8 shrink-0 place-items-center rounded-[9px] ${badge}`} aria-hidden="true">
                <Icon size={15} strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-[var(--ink)]">{item.title}</span>
                  {item.amountCents !== undefined && (
                    <MoneyText
                      value={item.amountCents}
                      className={`shrink-0 text-[13px] font-semibold tabular-nums ${isDanger ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
                    />
                  )}
                </div>
                <div className="mt-0.5 truncate text-[12px] text-[var(--muted)]">
                  {hidden ? `${month} · 摘要已隐藏` : item.sub}
                </div>
              </div>
              <button
                type="button"
                aria-label="忽略此条建议"
                disabled={digest.busyKey === item.key}
                onClick={() => digest.dismiss(item.key)}
                className="-mr-1 -mt-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-[var(--muted)] opacity-60 transition-opacity hover:bg-[var(--slot)] hover:text-[var(--ink)] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <X size={13} strokeWidth={1.75} />
              </button>
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--edge)]/65 pt-2">
              {"href" in item ? (
                <>
                  <Link
                    to={item.href}
                    onClick={onNavigate}
                    className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--muted)] no-underline transition-colors hover:text-[var(--ink)]"
                  >
                    查看
                    <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden />
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      digest.dismiss(item.key)
                      notify("已确认核对")
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[var(--radius-chip)] border-0 bg-[var(--accent-soft)] px-2.5 text-[12px] font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--on)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <Check size={13} strokeWidth={2.2} aria-hidden />
                    已核对
                  </button>
                </>
              ) : (
                <>
                  <span className="text-[11.5px] text-[var(--muted)]">快捷处理</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 rounded-[var(--radius-chip)] px-2.5 text-[12px]"
                    disabled={!!digest.busyKey}
                    onClick={() => void digest.runAction(item)}
                  >
                    {digest.busyKey === item.key ? "处理中…" : item.actionLabel}
                  </Button>
                </>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}
