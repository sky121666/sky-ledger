import { Check, Pencil } from "lucide-react"
import { CleanRow, EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, Tip } from "@/components/ui"
import { cn } from "@/lib/utils"
import type { Transaction } from "@/types/api"

export function LedgerRow({
  item: t,
  checked,
  hideDate = false,
  onToggle,
  onEdit,
}: {
  item: Transaction
  checked: boolean
  hideDate?: boolean
  onToggle: (id: number) => void
  onEdit: (item: Transaction) => void
}) {
  const isTransfer = t.type === "transfer"
  const isIncome = t.type === "income"
  const amount = isTransfer ? t.amount_cents : isIncome ? t.amount_cents : -t.amount_cents
  const accountText = isTransfer ? `${t.account_name} → ${t.to_account_name}` : t.account_name

  return (
    <CleanRow
      className="group"
      onClick={() => onEdit(t)}
      icon={
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label="选择交易"
            onClick={(e) => {
              e.stopPropagation()
              onToggle(t.id)
            }}
            className={cn(
              "inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors",
              checked
                ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)]"
                : "border-[var(--edge-strong)] bg-[var(--card)] hover:border-[var(--accent)]",
            )}
          >
            {checked && <Check size={12} strokeWidth={2.5} />}
          </button>
          <EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />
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
        className={isIncome ? "text-[14px] text-[var(--accent-ink)]" : "text-[14px] text-[var(--ink)]"}
      />
      <Tip label="编辑">
        <Button
          variant="icon"
          size="icon-sm"
          aria-label="编辑"
          className="md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:focus-visible:opacity-100"
          onClick={(e) => {
            e.stopPropagation()
            onEdit(t)
          }}
        >
          <Pencil size={14} />
        </Button>
      </Tip>
    </CleanRow>
  )
}
