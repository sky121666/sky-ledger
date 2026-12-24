import { Link, useInRouterContext, useLocation } from "react-router-dom"
import { useAiInbox } from "@/features/aiInbox"
import { BellRing, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button } from "@/components/ui"
import { useApp } from "@/core"
import { localDateFromISO, type PendingPayment } from "@/platform/nativePayments"

export interface PendingPaymentsProps {
  items: PendingPayment[]
  onConfirm: (item: PendingPayment) => void
  onDismiss: (hash: string) => void
}

export function PendingPaymentsBanner({ items, ...actions }: PendingPaymentsProps) {
  const routed = useInRouterContext()
  if (!items.length) return routed ? <AiStatus /> : null
  return <PaymentRow item={items[0]} total={items.length} {...actions} />
}

function AiStatus() {
  const { user } = useApp()
  const { readyCount, runningCount } = useAiInbox(user)
  const atHome = useLocation().pathname === "/"
  if (atHome || (!readyCount && !runningCount)) return null
  return (
    <div role="status" className="mb-3 flex flex-wrap justify-between gap-2 rounded-xl bg-[var(--slot)] px-3 py-2 text-[13px]">
      <span>{readyCount ? `AI 后台识别完成 ${readyCount} 笔待确认` : `AI 正在后台识别 ${runningCount} 张票据…`}</span>
      <Link to="/" className="font-medium text-[var(--accent-ink)]">去首页确认</Link>
    </div>
  )
}

export function PendingPaymentList({ items, onConfirm, onDismiss }: PendingPaymentsProps) {
  return (
    <div className="grid min-w-0 gap-2">
      {items.map((item, index) => (
        <PaymentRow key={item.hash} item={item} onConfirm={onConfirm} onDismiss={onDismiss} position={index + 1} />
      ))}
    </div>
  )
}

function PaymentRow({ item, onConfirm, onDismiss, position, total = 1 }: Omit<PendingPaymentsProps, "items"> & {
  item: PendingPayment
  position?: number
  total?: number
}) {
  const hidden = useApp().prefs.hide_amounts
  const label = item.merchant.trim() || "待确认支出"
  const hint = position ? `第 ${position} 条 · ${localDateFromISO(item.created_at)}` : undefined

  return (
    <div
      role={position ? "group" : "status"}
      aria-label={hint}
      className={`flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[13px] text-[var(--ink)] ${position ? "border-[var(--edge)]" : "mb-3 border-[var(--accent)]/30 bg-[var(--accent-soft)]/70"}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <BellRing size={15} className="shrink-0 text-[var(--accent-ink)]" />
        {hidden ? (
          <span className="truncate font-medium">{hint || `收到 ${total} 条支付通知待确认`}</span>
        ) : (
          <span className="truncate">
            <span className="font-medium">{label}</span>{" "}
            <MoneyText value={item.amount_cents} className="font-semibold text-[var(--accent-ink)]" />
            {total > 1 && <span className="text-[var(--muted)]">（共 {total} 条待确认）</span>}
            {hint && <span className="block text-[12px] text-[var(--muted)]">{hint}</span>}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button variant="primary" size="sm" className="max-md:h-10" onClick={() => onConfirm(item)}>
          确认记账
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="忽略支付通知" onClick={() => onDismiss(item.hash)}>
          <X size={14} />
        </Button>
      </div>
    </div>
  )
}
