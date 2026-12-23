import { Check } from "lucide-react"
import { EntityIcon, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import { cn, formatMoney, txTypeLabels } from "@/lib/utils"
import { useApp } from "@/core"
import { TransactionMenu } from "@/tools/Shortcuts"
import { transactionTools } from "@/tools/context"
import type { Transaction } from "@/types/api"

export function LedgerRow({
  item: t,
  checked,
  selectionMode = false,
  hideDate = false,
  onToggle,
  onEdit,
}: {
  item: Transaction
  checked: boolean
  selectionMode?: boolean
  hideDate?: boolean
  onToggle: (id: number) => void
  onEdit: (item: Transaction) => void
}) {
  const isTransfer = t.type === "transfer"
  const isIncome = t.type === "income"
  const amount = isTransfer ? t.amount_cents : isIncome ? t.amount_cents : -t.amount_cents
  const accountText = isTransfer ? `${t.account_name} → ${t.to_account_name}` : t.account_name
  const showBox = checked || selectionMode
  const hidden = useApp().prefs.hide_amounts
  const links = transactionTools(t)
  const entry = [t.occurred_on, t.remark || t.category_name, accountText, txTypeLabels[t.type], !hidden && formatMoney(t.amount_cents), t.id > 0 ? `编号 ${t.id}` : "待同步"].filter(Boolean).join(" ")

  const states = [
    t._pending && "待同步",
    t.suspect_of_id != null && "疑似重复",
    t.refund_of_id != null && "退款/报销",
    t.exclude_from_stats && "不计统计",
  ].filter(Boolean)
  const [primary, ...secondary] = states
  const details = [
    !hideDate && t.occurred_on,
    t.remark && t.category_name,
    (t.remark || t.category_name) && accountText,
    ...(t.tags ?? []).map((tag) => `#${tag}`),
    ...secondary,
  ].filter(Boolean)

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`编辑 ${entry}`}
      className="group [&>button]:rounded-[var(--radius-chip)] -mx-2 flex min-h-[54px] cursor-pointer items-center gap-3 rounded-[var(--radius-slot)] px-2 py-2.5 text-left hover:bg-[var(--slot)]/75 motion-safe:transition-colors max-sm:gap-2"
      onClick={() => onEdit(t)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return
        event.preventDefault()
        onEdit(t)
      }}
    >
      <EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-[var(--ink)]">{t.remark || t.category_name || accountText}</div>
        <span className="mt-0.5 flex flex-wrap text-[12px] text-[var(--muted)] items-center gap-y-0.5 whitespace-normal break-all">
          {primary && (
            <Badge tone={primary === "待同步" || primary === "疑似重复" ? "warn" : "neutral"}
              className="mr-1.5 rounded-[var(--radius-chip)] px-1.5 py-0 text-[11px]">
              {primary}
            </Badge>
          )}
          {details.map((detail, index) => (
            <span key={index} className="inline-flex max-w-full">
              {index > 0 && <span aria-hidden="true" className="whitespace-pre">{" · "}</span>}
              <span>{detail}</span>
            </span>
          ))}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end">
        <MoneyText value={amount} signed={!isTransfer}
          className={isIncome ? "text-[14px] text-[var(--income)]" : "text-[14px] text-[var(--ink)]"} />
        {(t.refunded_cents ?? 0) > 0 && (
          <span className="text-[11px] tabular-nums text-[var(--muted)]">已退 <MoneyText value={t.refunded_cents} /></span>
        )}
      </div>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={`选择交易 ${entry}`}
        onClick={(event) => {
          event.stopPropagation()
          onToggle(t.id)
        }}
        className={cn(
          "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] border motion-safe:transition-opacity",
          checked ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)]" : "border-[var(--edge-strong)] hover:border-[var(--accent)]",
          showBox ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:hidden",
        )}
      >
        {checked && <Check size={14} />}
      </button>
      <TransactionMenu id={t.id} links={links} />
    </div>
  )
}
