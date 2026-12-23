import { useState } from "react"
import { today, useApp } from "@/core"
import { BentoCard, BentoGrid, MoneyText } from "@/components/bento"
import { Button, DatePicker, EmptyState, Field, Input, SegmentedControl, Select } from "@/components/ui"
import { isAsset, tradeKinds, useAssetWrite, type AccountContext, type TradeKind } from "./api"
import { scaled, units, converted } from "./amounts"
import { CashField, EntryLink, Figure, WriteError, formGrid, hint, rowStyle } from "./AssetFields"

export function Portfolio({ account, book, cash }: AccountContext) {
  const hidden = useApp().prefs.hide_amounts
  const { busy, error, save, changed, reset } = useAssetWrite(book.trade_version)
  const [kind, setKind] = useState<TradeKind>("buy")
  const [symbol, setSymbol] = useState("")
  const [qty, setQty] = useState("")
  const [price, setPrice] = useState("")
  const [fee, setFee] = useState("")
  const [on, setOn] = useState(today)
  const [settlement, setCash] = useState(() => String(cash[0]?.id ?? ""))
  const [limit, setLimit] = useState(10)
  const positions = Object.values(book.positions)
  const open = positions.filter((p) => p.quantity_micros > 0)
  const selected = positions.find((p) => p.symbol === symbol.trim().toUpperCase())
  const marking = kind === "price"
  const quantity = marking ? 0 : units(qty, 6)
  const unitPrice = units(price, 2)
  const fees = marking || !fee ? 0 : units(fee, 2)
  const gross = converted(marking ? selected?.quantity_micros : quantity, unitPrice, 1000000n)
  const net = gross && fees !== undefined ? gross + (kind === "buy" ? fees : -fees) : undefined
  const tooMuch = kind === "sell" && (quantity ?? 0) > (selected?.quantity_micros ?? 0)
  const validDate = on <= today() && (!selected || on >= selected.valued_on)
  const enabled = !changed && symbol.trim() && net && net > 0 && Number.isSafeInteger(net) && validDate &&
    !tooMuch && (kind === "buy" || selected?.quantity_micros) && (marking || cash.some((c) => String(c.id) === settlement))
  const t = book.totals
  function select(k: TradeKind, s?: string) {
    setKind(k)
    setSymbol(s ?? (selected?.quantity_micros ? selected.symbol : k === "buy" ? "" : open[0]?.symbol ?? ""))
    setPrice("")
    setQty("")
    setFee("")
  }
  if (!isAsset(account)) return <EmptyState title="请切换到资产账户" description="信用卡和贷款账户仅支持外币收支。" />
  return (
    <BentoGrid>
      <BentoCard title="本账户投资组合">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Figure label="持仓市值" value={t.market_cents} />
          <Figure label="持仓成本" value={t.cost_cents} />
          <Figure label="已实现收益" value={t.realized_cents} signed />
          <Figure label="未实现收益" value={t.unrealized_cents} signed />
          <Figure label="累计费用" value={t.fees_cents} />
        </div>
        <p className={hint + " mt-3"}>市值已计入余额，卖出按加权平均成本结转。</p>
      </BentoCard>
      <BentoCard span={5} title={marking ? "更新最新市价" : "记录" + tradeKinds[kind]}>
        <form inert={busy} className={formGrid} onSubmit={async (e) => {
          e.preventDefault()
          if (!enabled) return
          if (await save("trades", {
            account_id: account.id, version: book.trade_version, kind, occurred_on: on,
            symbol: symbol.trim().toUpperCase(), quantity_micros: quantity, price_cents: unitPrice,
            fee_cents: fees, cash_account_id: marking ? null : Number(settlement),
          })) select("buy", "")
        }}>
          <SegmentedControl value={kind} items={tradeKinds} onChange={(v) => select(v)} />
          {kind === "buy" ? (
            <Field label="标的代码或名称">
              <Input value={symbol} maxLength={40} onChange={(e) => setSymbol(e.target.value)} />
            </Field>
          ) : (
            <Field label="持仓标的">
              <Select ariaLabel="持仓标的" value={symbol} onValueChange={setSymbol} placeholder={open.length ? "选择标的" : "暂无持仓"}
                options={open.map((p) => ({ value: p.symbol, label: p.symbol }))} />
            </Field>
          )}
          <div className={marking ? "grid gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3" : formGrid}>
            <Field label={marking ? "估值日期" : "成交日期"} error={!validDate ? "请在上次估值日与今天之间选择" : undefined}>
              <DatePicker value={on} onChange={setOn} ariaLabel="投资日期" />
            </Field>
            <Field label="每份价格（元）" error={price && !unitPrice ? "请输入正数，最多两位小数" : undefined}>
              <Input value={price} inputMode="decimal" placeholder="0.00" onChange={(e) => setPrice(e.target.value)} />
            </Field>
          </div>
          {!marking && <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="份额" error={tooMuch ? "卖出超过持仓" : qty && !quantity ? "请输入正数，最多 6 位小数" : undefined}>
                <Input value={qty} inputMode="decimal" placeholder="最多 6 位小数" onChange={(e) => setQty(e.target.value)} />
              </Field>
              <Field label="费用（元）" error={fees === undefined ? "费用最多两位小数" : undefined}>
                <Input value={fee} inputMode="decimal" placeholder="0.00" onChange={(e) => setFee(e.target.value)} />
              </Field>
            </div>
            <CashField cash={cash} value={settlement} set={setCash} />
          </>}
          <div className={marking ? "px-1" : "rounded-[var(--radius-slot)] bg-[var(--slot)] p-4"}>
            <Figure label={marking ? "更新后市值" : kind === "buy" ? "结算账户付出" : "结算账户收到"} value={net ?? 0} />
            {!marking && <p className={hint + " mt-1"}>{net !== undefined && net <= 0 ? "卖出费用须小于成交额" : "仅记录账务，不会发起真实交易。"}</p>}
          </div>
          <WriteError message={error} discard={changed ? () => { reset(); select("buy", "") } : undefined} />
          <Button type="submit" variant="primary" loading={busy} disabled={!enabled}>{marking ? "保存价格" : "记录" + tradeKinds[kind]}</Button>
        </form>
      </BentoCard>
      <BentoCard span={7} title="持仓与已清仓标的">
        {!positions.length && <EmptyState title="还没有持仓" description="记录首笔买入后，可查看成本和收益。" />}
        {positions.map((p) => (
          <div key={p.symbol} className={rowStyle}>
            <div className="flex flex-wrap justify-between gap-2">
              <strong>{p.symbol} · {p.quantity_micros ? (hidden ? "••••" : scaled(p.quantity_micros, 6)) + " 份" : "已清仓"}</strong>
              <MoneyText value={p.market_cents} />
            </div>
            {p.quantity_micros > 0 && (
              <div className="flex items-center gap-2 text-xs tabular-nums text-[var(--muted)]">
                <span>持仓占比</span>
                <div aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
                  <div className="h-full bg-[var(--accent)]"
                    style={{ width: `${hidden || !t.market_cents ? 0 : p.market_cents / t.market_cents * 100}%` }} />
                </div>
                <span>{hidden ? "••••" : t.market_cents ? (p.market_cents / t.market_cents * 100).toFixed(1) + "%" : "—"}</span>
              </div>
            )}
            <span className={hint}>估值日 {p.valued_on} · 单价 <MoneyText value={p.price_cents} /></span>
            <span className={hint}>成本 <MoneyText value={p.cost_cents} /> · 费用 <MoneyText value={p.fees_cents} /></span>
            <span className={hint}>已实现 <MoneyText signed value={p.realized_cents} /> · 未实现 <MoneyText signed value={p.unrealized_cents} />
              {p.quantity_micros > 0 && (
                <strong className={`ml-1 tabular-nums ${hidden || !p.unrealized_cents || !p.cost_cents ? "" :
                  p.unrealized_cents > 0 ? "text-[var(--income)]" : "text-[var(--danger)]"}`}>
                  {hidden ? "••••" : p.cost_cents ?
                    (p.unrealized_cents > 0 ? "+" : "") + (p.unrealized_cents / p.cost_cents * 100).toFixed(2) + "%" : "—"}
                </strong>
              )}
            </span>
            <div className="flex flex-wrap gap-2">
              {(p.quantity_micros ? ["buy", "sell", "price"] as const : ["buy"] as const).map((k) =>
                <Button key={k} size="sm" disabled={busy} variant="soft" onClick={() => select(k, p.symbol)}>{tradeKinds[k]}</Button>)}
            </div>
          </div>
        ))}
      </BentoCard>
      {!!book.events.length && <BentoCard title="投资记录">
        {book.events.slice(0, limit).map((e) => (
          <div key={e.id} className={rowStyle}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{e.occurred_on} · {tradeKinds[e.kind]} · {e.symbol}</strong>
              <EntryLink id={e.transaction_id} />
            </div>
            <span className={hint}>
              单价 <MoneyText value={e.price_cents} />
              {e.kind !== "price" && <> · {hidden ? "••••" : scaled(e.quantity_micros, 6)} 份 · 费用 <MoneyText value={e.fee_cents} /> · 结算 <MoneyText value={e.amount_cents} /></>}
            </span>
          </div>
        ))}
        {book.events.length > limit && <Button onClick={() => setLimit(limit + 10)}>更多记录</Button>}
      </BentoCard>}
    </BentoGrid>
  )
}
