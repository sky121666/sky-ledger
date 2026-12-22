import { Link } from "react-router-dom"
import { BentoCard } from "@/components/bento"
import { Button, DatePicker, Field, Input, Select } from "@/components/ui"
import { decimal, formatMoney } from "@/core"
import type { Account, Category } from "@/types/api"
import type { Draft, review } from "./draft"

interface Props {
  accounts: Account[]
  account: number
  choose: (account: number) => void
  categories: Category[]
  draft: Draft
  patch: (change: Partial<Draft>) => void
  totals: ReturnType<typeof review>
  save: () => void
  saving: boolean
  disabled: boolean
  error: string
}

export function Checkout({ accounts, account, choose, categories, draft, patch, totals, save, saving, disabled, error }: Props) {
  const { total, expected, difference, stocked, reason, receipt, allocations } = totals
  return (
    <BentoCard title="核对付款" span={4} className="self-start xl:sticky xl:top-5">
      <div className="grid min-w-0 gap-3 text-[13px]">
        <Field label="商户（可选）">
          <Input value={draft.merchant} maxLength={80} onChange={(e) => patch({ merchant: e.target.value })} placeholder="留空时以首件商品作备注" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
          <Field label="购物日期">
            <DatePicker ariaLabel="购物日期" value={draft.date} onChange={(date) => patch({ date })} />
          </Field>
          <Field label="付款账户">
            <Select ariaLabel="付款账户" options={accounts.map((v) => ({ value: String(v.id), label: v.name }))}
              value={account ? String(account) : ""} onValueChange={(v) => choose(Number(v))} />
          </Field>
        </div>
        {!accounts.length && <Link className="underline" to="/accounts">请先添加可用账户</Link>}
        <div className="flex justify-between border-t border-[var(--edge)] pt-3">
          <span>商品合计</span><strong className="tabular-nums">{formatMoney(total)}</strong>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="整单优惠（元）">
            <Input placeholder="0.00" inputMode="decimal" value={draft.discount} onChange={(e) => patch({ discount: e.target.value })} />
          </Field>
          <Field label="实付（元）">
            <Input placeholder="0.00" inputMode="decimal" value={draft.paid} onChange={(e) => patch({ paid: e.target.value })} />
          </Field>
        </div>
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>应付 {formatMoney(expected)}</span>
            {expected !== null && expected > 0 && !draft.paid &&
              <Button variant="accent" size="sm" onClick={() => patch({ paid: decimal(expected) })}>填入应付</Button>}
            {difference !== null && <span className={difference ? "text-[var(--danger)]" : "text-[var(--accent-ink)]"}>
              {difference ? `实付${difference > 0 ? "少" : "多"} ${formatMoney(Math.abs(difference))}` : "金额一致"}
            </span>}
          </div>
          {reason && <p className="text-[12px] text-[var(--muted)]">{reason}</p>}
        </div>
        {receipt && (
          <div className="grid gap-2 rounded-xl bg-[var(--slot)] p-3">
            <div className="text-[12px] text-[var(--muted)]">按分类占比分摊优惠</div>
            {allocations.map((v) => (
              <div key={v.id} className="flex justify-between gap-1">
                <span className="truncate">{categories.find((c) => c.id === v.id)?.name}</span>
                <span className="font-medium tabular-nums">{formatMoney(v.amount)}</span>
              </div>
            ))}
          </div>
        )}
        <Button variant="primary" size="lg" loading={saving} disabled={disabled || !receipt} onClick={save}>
          保存一笔支出{stocked ? `并入库 ${stocked} 项` : ""}
        </Button>
        {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
      </div>
    </BentoCard>
  )
}
