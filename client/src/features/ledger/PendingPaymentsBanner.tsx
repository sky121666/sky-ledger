import { BellRing, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button } from "@/components/ui"
import { useApp } from "@/core"
import type { PendingPayment } from "@/platform/nativePayments"

export function PendingPaymentsBanner({
  items,
  onConfirm,
  onDismiss,
}: {
  items: PendingPayment[]
  onConfirm: (item: PendingPayment) => void
  onDismiss: (hash: string) => void
}) {
  const hidden = useApp().prefs.hide_amounts
  if (!items.length) return null
  const head = items[0]
  const label = head.merchant.trim() || "待确认支出"

  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)]/70 px-3.5 py-2.5 text-[13px] text-[var(--ink)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <BellRing size={15} className="shrink-0 text-[var(--accent-ink)]" />
        {hidden ? (
          <span className="truncate font-medium">收到 {items.length} 条支付通知待确认</span>
        ) : (
          <span className="truncate">
            <span className="font-medium">{label}</span>{" "}
            <MoneyText value={head.amount_cents} className="font-semibold text-[var(--accent-ink)]" />
            {items.length > 1 && <span className="text-[var(--muted)]">（共 {items.length} 条待确认）</span>}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button variant="primary" size="sm" onClick={() => onConfirm(head)}>
          确认记账
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="忽略支付通知" onClick={() => onDismiss(head.hash)}>
          <X size={14} />
        </Button>
      </div>
    </div>
  )
}
