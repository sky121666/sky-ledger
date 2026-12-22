import { Check, Pencil } from "lucide-react"
import { CleanRow, EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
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
  const links = selectionMode ? [] : transactionTools(t)
  const entry = [t.occurred_on, t.remark || t.category_name, accountText, txTypeLabels[t.type], !hidden && formatMoney(t.amount_cents), t.id > 0 ? `编号 ${t.id}` : "待同步"].filter(Boolean).join(" ")

  return (
    <CleanRow
      interactiveContainer="div"
      className="group"
      onClick={() => onEdit(t)}
      icon={
        <div className="relative flex h-8 w-8 shrink-0 items-center justify-center">
          <EntityIcon
            name={t.category_icon || (isTransfer ? "transfer" : "tag")}
            size="sm"
            className={cn("transition-opacity duration-150", showBox ? "opacity-0" : "group-hover:opacity-0")}
          />
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={`选择交易 ${entry}`}
            onClick={(e) => {
              e.stopPropagation()
              onToggle(t.id)
            }}
            className={cn(
              "absolute inset-0 m-auto inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md border transition-opacity duration-150",
              checked
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)] opacity-100"
                : showBox
                  ? "border-[var(--edge-strong)] bg-[var(--card)] opacity-100 hover:border-[var(--accent)]"
                  : "border-[var(--edge-strong)] bg-[var(--card)] opacity-0 hover:border-[var(--accent)] group-hover:opacity-100 focus-visible:opacity-100",
            )}
          >
            {checked && <Check size={12} strokeWidth={2.5} />}
          </button>
        </div>
      }
      title={t.remark || t.category_name || accountText}
      sub={
        <span className="flex flex-wrap items-center gap-1.5">
          {!hideDate && <span className="tabular-nums">{t.occurred_on}</span>}
          <span>
            {hideDate
              ? [t.category_name, accountText].filter(Boolean).join(" · ")
              : `· ${accountText}`}
          </span>
          {t._pending && (
            <Badge tone="warn" className="px-1.5 py-0 text-[11px]">
              待同步
            </Badge>
          )}
          {t.refund_of_id != null && (
            <Badge tone="accent" className="px-1.5 py-0 text-[11px]">
              退款/报销
            </Badge>
          )}
          {(t.refunded_cents ?? 0) > 0 && (
            <Badge tone="accent" className="px-1.5 py-0 text-[11px] tabular-nums">
              已退 <MoneyText value={t.refunded_cents} />
            </Badge>
          )}
          {t.exclude_from_stats && (
            <Badge tone="neutral" className="px-1.5 py-0 text-[11px]">
              不计统计
            </Badge>
          )}
          {t.suspect_of_id != null && (
            <Badge tone="warn" className="px-1.5 py-0 text-[11px]">
              疑似重复
            </Badge>
          )}
          {t.tags?.slice(0, 3).map((tag) => (
            <Badge key={tag} tone="neutral" className="px-1.5 py-0 text-[11px]">
              #{tag}
            </Badge>
          ))}
        </span>
      }
    >
      <MoneyText
        value={amount}
        signed={!isTransfer}
        className={isIncome ? "text-[14px] text-[var(--income)]" : "text-[14px] text-[var(--ink)]"}
      />
      <Button
        variant="icon"
        size="icon-sm"
        aria-label={`编辑 ${entry}`}
        title="编辑"
        className={cn("md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:focus-visible:opacity-100", links.length > 0 && "max-md:hidden")}
        onClick={(e) => {
          e.stopPropagation()
          onEdit(t)
        }}
      >
        <Pencil size={14} />
      </Button>
      <TransactionMenu id={t.id} links={links} />
    </CleanRow>
  )
}
