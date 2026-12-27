import { CalendarRange, Check, HandCoins, Paperclip } from "lucide-react"
import { EntityIcon, MoneyText, resolveTagColors } from "@/components/bento"
import { Badge } from "@/components/ui"
import { cn, formatMoney, txTypeLabels } from "@/lib/utils"
import { client, useApp } from "@/core"
import { TransactionMenu, type MenuToolLink } from "@/tools/Shortcuts"
import { transactionTools } from "@/tools/context"
import type { ListResponse, Tag, Transaction } from "@/types/api"

function liabilityLinks(t: Transaction): MenuToolLink[] {
  if (!(t.id > 0) || t._pending || t.refund_of_id || !(t.amount_cents > 0)) return []
  const note = t.remark?.trim() || t.category_name || ""
  const out: MenuToolLink[] = []
  if (t.type === "expense") {
    const qs = new URLSearchParams({ intent: "plan", total_cents: String(t.amount_cents) })
    if (note) { qs.set("name", note); qs.set("note", `${t.occurred_on} 明细转入`) }
    out.push({ label: "转为分期", path: `/tools/liabilities?${qs}`, Icon: CalendarRange })
  }
  const lqs = new URLSearchParams({
    tab: "lendings",
    intent: "lending",
    direction: t.type === "income" ? "borrowed" : "lent",
    amount_cents: String(t.amount_cents),
  })
  if (note) lqs.set("note", note)
  out.push({ label: "记为借条", path: `/tools/liabilities?${lqs}`, Icon: HandCoins })
  return out
}

export const LEDGER_GRID_COLS =
  "md:grid md:grid-cols-[2rem_minmax(0,1fr)_6.5rem_8rem_7rem_1.75rem] lg:grid-cols-[2rem_minmax(0,1fr)_7.5rem_10rem_7rem_1.75rem] md:items-center md:gap-x-3"

export const LEDGER_GRID_COLS_SELECT =
  "md:grid md:grid-cols-[2rem_minmax(0,1fr)_6.5rem_8rem_7rem_1.5rem_1.75rem] lg:grid-cols-[2rem_minmax(0,1fr)_7.5rem_10rem_7rem_1.5rem_1.75rem] md:items-center md:gap-x-3"

export function LedgerRow({
  item: t,
  checked,
  selectionMode = false,
  hideDate = false,
  tagColors,
  onToggle,
  onEdit,
}: {
  item: Transaction
  checked: boolean
  selectionMode?: boolean
  hideDate?: boolean
  tagColors?: ReadonlyMap<string, string | undefined>
  onToggle: (id: number) => void
  onEdit: (item: Transaction) => void
}) {
  const isTransfer = t.type === "transfer"
  const isIncome = t.type === "income"
  const amount = isTransfer ? t.amount_cents : isIncome ? t.amount_cents : -t.amount_cents
  const accountText = isTransfer ? `${t.account_name} → ${t.to_account_name}` : t.account_name
  const showBox = checked || selectionMode
  const hidden = useApp().prefs.hide_amounts
  const links = [...transactionTools(t), ...liabilityLinks(t)]
  const entry = [t.occurred_on, t.remark || t.category_name, accountText, txTypeLabels[t.type], !hidden && formatMoney(t.amount_cents), t.id > 0 ? `编号 ${t.id}` : "待同步"].filter(Boolean).join(" ")

  const states = [
    t._pending && "待同步",
    t.suspect_of_id != null && "疑似重复",
    t.refund_of_id != null && "退款/报销",
    t.exclude_from_stats && "不计统计",
  ].filter(Boolean)
  const [primary, ...secondary] = states
  const rowTags = t.tags ?? []
  const cachedTags = !tagColors && rowTags.length > 0 ? client.getQueryData<ListResponse<Tag>>(["tags"])?.items : undefined
  const getTagColor = (name: string) => tagColors ? tagColors.get(name) : cachedTags?.find((x) => x.name === name)?.color
  const fileCount = t.file_count ?? 0
  const hasExtras = rowTags.length > 0 || secondary.length > 0 || fileCount > 0
  const spanRows = hasExtras ? "md:row-span-2" : undefined
  const mobileTitle = "max-md:order-first max-md:w-full max-md:truncate max-md:text-[14px] max-md:font-medium max-md:text-[var(--ink)]"

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`编辑 ${entry}`}
      className={cn(
        "[&>button]:rounded-[var(--radius-chip)] flex min-h-[54px] cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 text-left md:min-h-[42px] md:py-1.5 [@media(hover:hover)]:hover:bg-[var(--slot)]/75 active:bg-[var(--slot)] motion-safe:transition-[background-color,scale] motion-safe:active:scale-[0.994] max-sm:gap-2",
        showBox ? LEDGER_GRID_COLS_SELECT : LEDGER_GRID_COLS,
      )}
      onClick={() => onEdit(t)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return
        event.preventDefault()
        onEdit(t)
      }}
    >
      <EntityIcon
        name={t.category_icon || (isTransfer ? "transfer" : "tag")}
        color={t.category_color}
        hint={!isTransfer && (!t.category_icon || t.category_icon === "tag") ? t.category_name || t.remark : undefined}
        size="sm"
        className={cn("md:col-start-1 md:row-start-1", spanRows)}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-center wrap-anywhere text-[12px] text-[var(--muted)] md:contents">
        <div className="contents md:col-start-2 md:row-start-1 md:flex md:min-w-0 md:items-center md:gap-1.5">
          <span className={cn("md:block md:truncate md:text-[14px] md:font-medium md:text-[var(--ink)]", t.remark ? mobileTitle : "max-md:hidden")}>{t.remark || txTypeLabels[t.type]}</span>
          {primary && (
            <Badge tone={primary === "待同步" || primary === "疑似重复" ? "warn" : "neutral"}
              className="max-md:mr-1.5 md:shrink-0 rounded-[var(--radius-chip)] px-1.5 py-0 text-[11px]">
              {primary}
            </Badge>
          )}
          {!hideDate && <span className="md:shrink-0">{t.occurred_on}<span aria-hidden="true" className="whitespace-pre md:hidden"> · </span></span>}
        </div>
        <span className={cn("md:col-start-3 md:row-start-1 md:truncate md:text-right md:text-[13px] md:text-[var(--ink-secondary)]", spanRows, !t.remark && t.category_name && mobileTitle)}>
          {t.category_name}
        </span>
        {t.category_name && accountText && (
          <span className={t.remark ? "contents md:hidden" : "hidden"}>
            <span aria-hidden="true" className="whitespace-pre">{" · "}</span>
          </span>
        )}
        <span className={cn("md:col-start-4 md:row-start-1 md:truncate md:text-right md:text-[13px] md:text-[var(--ink-secondary)]", spanRows, !t.remark && !t.category_name && mobileTitle)}>
          {accountText}
        </span>
        {hasExtras && (
          <div className="max-md:mt-0.5 flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)] md:col-start-2 md:row-start-2">
            {rowTags.map((tag, index) => {
              const tint = resolveTagColors(getTagColor(tag))
              const prevTint = index > 0 ? resolveTagColors(getTagColor(rowTags[index - 1])) : undefined
              return (
                <span key={tag} className="inline-flex max-w-full items-center">
                  {index > 0 && !tint && !prevTint && <span aria-hidden="true" className="whitespace-pre">{" · "}</span>}
                  {tint ? (
                    <span style={tint} className="inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0 text-[11px] font-medium leading-4">
                      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: tint.color }} />
                      <span className="truncate [text-autospace:no-autospace]">#{tag}</span>
                    </span>
                  ) : (
                    <span className="[text-autospace:no-autospace]">#{tag}</span>
                  )}
                </span>
              )
            })}
            {secondary.map((detail, index) => (
              <span key={index} className="inline-flex max-w-full">
                {(index > 0 || (rowTags.length > 0 && !resolveTagColors(getTagColor(rowTags[rowTags.length - 1])))) && <span aria-hidden="true" className="whitespace-pre">{" · "}</span>}
                <span>{detail}</span>
              </span>
            ))}
            {fileCount > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5">
                {(secondary.length > 0 || (rowTags.length > 0 && !resolveTagColors(getTagColor(rowTags[rowTags.length - 1])))) && <span aria-hidden="true" className="whitespace-pre">{" · "}</span>}
                <Paperclip size={11.5} aria-hidden />
                <span>{fileCount} 个附件</span>
              </span>
            )}
          </div>
        )}
      </div>
      <div className={cn("flex shrink-0 flex-col items-end md:col-start-5 md:row-start-1", spanRows)}>
        <MoneyText value={amount} signed={!isTransfer}
          className={isIncome ? "text-[14px] text-[var(--income)]" : !isTransfer ? "text-[14px] text-[var(--danger)]" : "text-[14px] text-[var(--ink)]"} />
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
            "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] border md:col-start-6 md:row-start-1 md:justify-self-center",
            spanRows,
            checked ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)]" : "border-[var(--edge-strong)] hover:border-[var(--accent)]",
          )}
        >
          {checked && <Check size={14} />}
        </button>
      )}
      <div className={cn("shrink-0 md:row-start-1 md:flex md:size-7 md:items-center md:justify-center", showBox ? "md:col-start-7" : "md:col-start-6", spanRows)}>
        <TransactionMenu id={t.id} links={links} />
      </div>
    </div>
  )
}
