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
  const extras = [...(t.tags ?? []).map((tag) => `#${tag}`), ...secondary]
  const mobileTitle = "max-lg:order-first max-lg:w-full max-lg:truncate max-lg:text-[14px] max-lg:font-medium max-lg:text-[var(--ink)]"

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`编辑 ${entry}`}
      className="[&>button]:rounded-[var(--radius-chip)] -mx-2 flex min-h-[54px] cursor-pointer items-center gap-3 rounded-[var(--radius-slot)] px-2 py-2.5 text-left [@media(hover:hover)]:hover:bg-[var(--slot)]/75 active:bg-[var(--slot)] motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.994] max-sm:gap-2"
      onClick={() => onEdit(t)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return
        event.preventDefault()
        onEdit(t)
      }}
    >
      <EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center break-all text-[12px] text-[var(--muted)] lg:grid lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.4fr)] lg:items-center lg:gap-x-4 lg:gap-y-0.5">
        <div className={cn("contents lg:col-start-1 lg:row-start-1 lg:flex lg:min-w-0 lg:items-center lg:gap-1.5", !extras.length && "lg:row-span-2")}>
          <span className={cn("lg:block lg:truncate lg:text-[14px] lg:font-medium lg:text-[var(--ink)]", t.remark ? mobileTitle : "max-lg:hidden")}>{t.remark || txTypeLabels[t.type]}</span>
          {primary && (
            <Badge tone={primary === "待同步" || primary === "疑似重复" ? "warn" : "neutral"}
              className="max-lg:mr-1.5 lg:shrink-0 rounded-[var(--radius-chip)] px-1.5 py-0 text-[11px]">
              {primary}
            </Badge>
          )}
          {!hideDate && <span className="lg:shrink-0">{t.occurred_on}<span aria-hidden="true" className="whitespace-pre lg:hidden"> · </span></span>}
        </div>
        <span className={cn("lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:self-center lg:truncate lg:text-[13px] lg:text-[var(--ink-secondary)]", !t.remark && t.category_name && mobileTitle)}>
          {t.category_name}
        </span>
        {t.category_name && accountText && (
          <span className={t.remark ? "contents" : "hidden lg:contents"}>
            <span aria-hidden="true" className="whitespace-pre lg:sr-only">{" · "}</span>
          </span>
        )}
        <span className={cn("lg:col-start-3 lg:row-start-1 lg:row-span-2 lg:self-center lg:truncate lg:text-[13px] lg:text-[var(--ink-secondary)]", !t.remark && !t.category_name && mobileTitle)}>
          {accountText}
        </span>
        {extras.length > 0 && (
          <div className="contents lg:col-start-1 lg:row-start-2 lg:flex lg:min-w-0 lg:flex-wrap lg:items-center lg:text-[11.5px] lg:text-[var(--muted)]">
            {extras.map((detail, index) => (
              <span key={index} className="inline-flex max-w-full">
                <span aria-hidden="true" className={cn("whitespace-pre", index === 0 && (t.remark || t.category_name ? "lg:hidden" : "hidden"))}>{" · "}</span>
                <span>{detail}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end lg:min-w-28">
        <MoneyText value={amount} signed={!isTransfer}
          className={isIncome ? "text-[14px] text-[var(--income)]" : "text-[14px] text-[var(--ink)]"} />
        {(t.refunded_cents ?? 0) > 0 && (
          <span className="text-[11px] tabular-nums text-[var(--muted)]">已退 <MoneyText value={t.refunded_cents} /></span>
        )}
      </div>
      {showBox && (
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
            "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] border",
            checked ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)]" : "border-[var(--edge-strong)] hover:border-[var(--accent)]",
          )}
        >
          {checked && <Check size={14} />}
        </button>
      )}
      {!links.length && <span aria-hidden className="hidden size-7 shrink-0 lg:block" />}
      <TransactionMenu id={t.id} links={links} />
    </div>
  )
}
