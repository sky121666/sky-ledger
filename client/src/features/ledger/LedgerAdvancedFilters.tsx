import { FilterChip } from "@/components/bento"
import { Button, DatePicker, Input } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import type { Account, Category, Tag } from "@/types/api"
import type { LedgerFilters } from "./api"
import { LedgerAmountFilterChip } from "./LedgerAmountFilterChip"

export function OptionList({
  value,
  options,
  onSelect,
}: {
  value: string
  options: Array<{ value: string; label: string }>
  onSelect: (v: string) => void
}) {
  return (
    <div className="grid max-h-[240px] gap-1 overflow-y-auto">
      {options.map((opt) => (
        <Button
          key={opt.value || "all"}
          variant={value === opt.value ? "accent" : "ghost"}
          size="sm"
          onClick={() => onSelect(opt.value)}
          className="justify-start rounded-[var(--radius-chip)] px-2.5"
        >
          <span className="truncate">{opt.label}</span>
        </Button>
      ))}
    </div>
  )
}

export function LedgerAdvancedFilters({ filters, accounts, categories, tags, onChange, isAllTime, onAllTime }: {
  isAllTime: boolean
  onAllTime: () => void
  filters: LedgerFilters
  accounts: Account[]
  categories: Category[]
  tags: Tag[]
  onChange: (patch: Partial<LedgerFilters>) => void
}) {
  const defaultMonth = monthISO()
  const typeLabel = txTypeLabels[filters.type as keyof typeof txTypeLabels] || "类型"
  const accountLabel = accounts.find((a) => String(a.id) === filters.account_id)?.name || "账户"
  const catLabel = categories.find((c) => String(c.id) === filters.category_id)?.name || "分类"
  const tagLabel = filters.tag ? `#${filters.tag}` : "标签"
  const dateLabel = filters.start || filters.end ? `${filters.start || "起"} ~ ${filters.end || "止"}` : "日期"

  return (
    <div className="flex flex-wrap items-center gap-2 pt-2 [&>button]:rounded-[var(--radius-chip)] [&>button]:border-transparent">
      <Button variant={isAllTime ? "accent" : "soft"} size="sm" aria-pressed={isAllTime}
        onClick={onAllTime} className="h-9 text-[13px] max-md:h-10 max-md:px-2">
        全部时间
      </Button>
      <FilterChip label={typeLabel} active={Boolean(filters.type)} onClear={() => onChange({ type: "" })}>
        {(close) => (
          <OptionList
            value={filters.type}
            onSelect={(type) => {
              onChange({ type })
              close()
            }}
            options={[
              { value: "", label: "全部类型" },
              { value: "expense", label: "支出" },
              { value: "income", label: "收入" },
              { value: "transfer", label: "转账" },
            ]}
          />
        )}
      </FilterChip>
      <FilterChip label={accountLabel} active={Boolean(filters.account_id)} onClear={() => onChange({ account_id: "" })}>
        {(close) => (
          <OptionList
            value={filters.account_id}
            onSelect={(account_id) => {
              onChange({ account_id })
              close()
            }}
            options={[
              { value: "", label: "全部账户" },
              ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
            ]}
          />
        )}
      </FilterChip>
      <FilterChip label={catLabel} active={Boolean(filters.category_id)} onClear={() => onChange({ category_id: "" })}>
        {(close) => (
          <OptionList
            value={filters.category_id}
            onSelect={(category_id) => {
              onChange({ category_id })
              close()
            }}
            options={[
              { value: "", label: "全部分类" },
              ...categories.map((c) => ({ value: String(c.id), label: c.name })),
            ]}
          />
        )}
      </FilterChip>
      <FilterChip label={tagLabel} active={Boolean(filters.tag)} onClear={() => onChange({ tag: "" })}>
        {(close) => (
          <div className="grid gap-2">
            <Input
              value={filters.tag}
              onChange={(e) => onChange({ tag: e.target.value })}
              placeholder="输入标签名"
              className="h-9 text-[13px]"
            />
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.slice(0, 12).map((t) => (
                  <Button
                    key={t.id}
                    variant={filters.tag === t.name ? "accent" : "soft"}
                    size="sm"
                    onClick={() => {
                      onChange({ tag: filters.tag === t.name ? "" : t.name })
                      close()
                    }}
                    className="h-7 rounded-[var(--radius-chip)] px-2.5 text-[12px]"
                  >
                    #{t.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </FilterChip>
      <FilterChip label={dateLabel} active={Boolean(filters.start || filters.end)} onClear={() => onChange({ start: "", end: "", month: defaultMonth })}>
        <div className="grid gap-2">
          <DatePicker value={filters.start} onChange={(start) => onChange({ start, month: "" })} placeholder="开始日期" allowClear />
          <DatePicker value={filters.end} onChange={(end) => onChange({ end, month: "" })} placeholder="结束日期" allowClear />
        </div>
      </FilterChip>
      <LedgerAmountFilterChip
        key={JSON.stringify([filters.min_amount_cents, filters.max_amount_cents])}
        minCents={filters.min_amount_cents}
        maxCents={filters.max_amount_cents}
        onApply={(min_amount_cents, max_amount_cents) => onChange({ min_amount_cents, max_amount_cents })}
      />
    </div>
  )
}
