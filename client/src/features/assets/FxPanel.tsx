import { useState } from "react"
import { decimal, today, useApp } from "@/core"
import { BentoCard, BentoGrid, MoneyText } from "@/components/bento"
import { Button, DatePicker, EmptyState, Field, Input, SegmentedControl, Select } from "@/components/ui"
import type { Category } from "@/types/api"
import { fxKinds, isAsset, useAssets, useAssetWrite, type AccountContext, type FxKind, type Rates } from "./api"
import { scaled, units, converted } from "./amounts"
import { CashField, EntryLink, WriteError, formGrid, hint, rowStyle } from "./AssetFields"

type Props = AccountContext & { rates: Rates; rateId?: number; manage: () => void }

export function FxPanel({ account, book, cash, rates, rateId, manage }: Props) {
  const hidden = useApp().prefs.hide_amounts
  const { busy, error, save, changed, reset } = useAssetWrite(book.fx_version)
  const [kind, setKind] = useState<FxKind>("expense")
  const [original, setOriginal] = useState("")
  const [on, setOn] = useState(today)
  const [memo, setMemo] = useState("")
  const [category, setCategory] = useState("none")
  const [settlement, setCash] = useState(() => String(cash[0]?.id ?? ""))
  const [limit, setLimit] = useState(10)
  const exchange = kind === "exchange" || kind === "redeem"
  const categories = useAssets<{ items: Category[] }>("categories")
  const applicable = rates.items.filter((r) => r.rate_on <= on)
  // 固定录入时选用的汇率，刷新后不可沿用同一笔金额自动切换币种或报价。
  const [choice, setChoice] = useState(() => rateId ? rates.items.find(r => r.id === rateId) : applicable[0])
  const available = rates.items.find(r => r.id === choice?.id)
  const outdated = !!choice && choice.version !== available?.version
  const rate = !outdated && available && available.rate_on <= on ? available : undefined
  const cents = units(original, 2)
  const amount = converted(cents, rate?.rate_e8, 100000000n)
  const balance = rate && book.balances[rate.currency]
  const tooMuch = kind === "redeem" && (cents ?? 0) > (balance?.original_cents ?? 0)
  const enabled = !changed && rate && amount && !tooMuch && on <= today() &&
    (!exchange || (isAsset(account) && cash.some((c) => String(c.id) === settlement)))
  return (
    <BentoGrid>
      <BentoCard span={5} title="外币记账" action={<Button variant="soft" size="sm" onClick={manage}>管理汇率</Button>}>
        {!rates.items.length && !original && !memo ? (
          <EmptyState title="先添加一条汇率" description="按交易日选择手动汇率，折合人民币记入当前账户。"
            action={<Button variant="primary" onClick={manage}>添加汇率</Button>} />
        ) : (
          <form inert={busy} className={formGrid} onSubmit={async (e) => {
            e.preventDefault()
            if (!enabled || !rate) return
            const ok = await save("fx", {
              account_id: account.id, version: book.fx_version, occurred_on: on, kind, original_cents: cents,
              rate_id: rate.id, rate_version: rate.version, remark: memo.trim(),
              cash_account_id: exchange ? Number(settlement) : null,
              category_id: exchange || category === "none" ? null : Number(category),
            })
            if (ok) { setOriginal(""); setMemo("") }
          }}>
            <SegmentedControl items={fxKinds} value={kind} onChange={(k) => { setKind(k); setCategory("none") }} />
            <Field label="交易日期" error={on > today() ? "交易日期不能晚于今天" : undefined}>
              <DatePicker ariaLabel="交易日期" value={on} onChange={setOn} />
            </Field>
            <Field label="入账汇率" error={outdated ? "汇率已更新或移除，请重新选择" : !rate ? "请选择交易日或更早的汇率" : undefined}>
              <Select ariaLabel="入账汇率" value={String(rate?.id ?? "")} onValueChange={(s) => { if (s) setChoice(applicable.find(r => r.id === Number(s))) }}
                options={applicable.map((r) => ({ value: String(r.id), label: r.currency + " · " + scaled(r.rate_e8) + " · " + r.rate_on + " · " + r.source }))} />
            </Field>
            <Field label="原币金额" error={tooMuch ? "兑回金额超过购汇余额" : original && rate && !amount ? "请填正数，最多两位小数，折合至少一分" : undefined}>
              <Input inputMode="decimal" placeholder={(rate?.currency ?? "") + " 0.00"} value={original} onChange={(e) => setOriginal(e.target.value)} />
            </Field>
            {exchange ? (
              isAsset(account) ? <CashField cash={cash} value={settlement} set={setCash} /> : <p className={hint}>请先切换到非负债账户。</p>
            ) : (
              <Field label="收支分类">
                <Select ariaLabel="收支分类" value={category} onValueChange={setCategory}
                  options={[{ value: "none", label: "不指定分类" }, ...(categories.data?.items ?? []).filter((c) => c.type === kind).map((c) => ({ value: String(c.id), label: c.name }))]} />
              </Field>
            )}
            <Field label="备注"><Input maxLength={240} value={memo} onChange={(e) => setMemo(e.target.value)} /></Field>
            <div className="rounded-[var(--radius-slot)] bg-[var(--slot)] p-4">
              <div className="flex flex-wrap justify-between gap-2 text-sm">折合 {rates.base_currency} <MoneyText value={amount} /></div>
              <p className={hint + " mt-2"}>{exchange ? (kind === "exchange" ? "从结算账户转入当前账户。" : "从当前账户转回结算账户，汇差计入净值。") + "兑换不计收支。" : "按笔锁定汇率，直接记入收支，不改变购汇余额。"}</p>
            </div>
            <WriteError message={error} discard={changed ? () => { reset(); setOriginal(""); setMemo("") } : undefined} />
            <Button type="submit" variant="primary" loading={busy} disabled={!enabled}>记录{fxKinds[kind]}</Button>
          </form>
        )}
      </BentoCard>
      <BentoCard span={7} title="兑换余额与原币记录">
        {Object.values(book.balances).map((b) => (
          <div key={b.currency} className="mb-3 grid gap-1 rounded-[var(--radius-slot)] bg-[var(--slot)] p-4 text-sm">
            <strong>{b.currency} {hidden ? "••••" : decimal(b.original_cents)}</strong>
            <span className={hint}>成本 <MoneyText value={b.cost_cents} /> · 已实现汇差 <MoneyText value={b.realized_cents} signed /></span>
          </div>
        ))}
        {!book.entries.length && <EmptyState title="当前账户还没有外币记录" size="card" />}
        {book.entries.slice(0, limit).map((e) => (
          <div className={rowStyle} key={e.id}>
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{fxKinds[e.kind]} · {e.currency} {hidden ? "••••" : decimal(e.original_cents)}</strong>
              <MoneyText value={e.amount_cents} />
            </div>
            <div className={hint}>{e.occurred_on} · {e.remark}</div>
            <div className={hint}>锁定汇率 {scaled(e.rate_e8)} · {e.rate_on} · {e.source}</div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {e.kind === "redeem" && <span>汇差 <MoneyText value={e.adjustment_cents} signed /></span>}
              <EntryLink id={e.transaction_id} />
            </div>
          </div>
        ))}
        {book.entries.length > limit && <Button onClick={() => setLimit(limit + 10)}>更多记录</Button>}
      </BentoCard>
    </BentoGrid>
  )
}
