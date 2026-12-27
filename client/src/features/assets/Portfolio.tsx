import { useState } from "react"
import { today, useApp } from "@/core"
import { BentoCard, BentoGrid, MoneyText } from "@/components/bento"
import { Button, EmptyState, Input } from "@/components/ui"
import { isAsset, tradeKinds, useAssetWrite, type AccountContext, type Position, type TradeKind } from "./api"
import { scaled, units } from "./amounts"
import { EntryLink, Figure, WriteError, hint, rowStyle } from "./AssetFields"

interface Props extends AccountContext {
  onTrade: (kind: TradeKind, symbol?: string) => void
}

export function Portfolio({ account, book, onTrade }: Props) {
  const hidden = useApp().prefs.hide_amounts
  const { busy, error, save } = useAssetWrite(book.trade_version)
  const [limit, setLimit] = useState(10)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [savingSymbol, setSavingSymbol] = useState("")
  const positions = Object.values(book.positions)
  const t = book.totals
  if (!isAsset(account)) return <EmptyState title="请切换到资产账户" description="信用卡和贷款账户仅支持外币收支。" />

  async function quickPrice(p: Position) {
    const unitPrice = units(drafts[p.symbol] ?? "", 2)
    if (!unitPrice || busy) return
    setSavingSymbol(p.symbol)
    const now = today()
    const ok = await save("trades", {
      account_id: account.id,
      version: book.trade_version,
      kind: "price",
      occurred_on: now >= p.valued_on ? now : p.valued_on,
      symbol: p.symbol,
      quantity_micros: 0,
      price_cents: unitPrice,
      fee_cents: 0,
      cash_account_id: null,
    })
    setSavingSymbol("")
    if (ok) setDrafts((prev) => ({ ...prev, [p.symbol]: "" }))
  }
  return (
    <BentoGrid>
      <BentoCard span={12} title="本账户投资组合">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Figure label="持仓市值" value={t.market_cents} />
          <Figure label="持仓成本" value={t.cost_cents} />
          <Figure label="已实现收益" value={t.realized_cents} signed />
          <Figure label="未实现收益" value={t.unrealized_cents} signed />
          <Figure label="累计费用" value={t.fees_cents} />
        </div>
        <p className={hint + " mt-3"}>市值已计入余额，卖出按加权平均成本结转。</p>
      </BentoCard>
      <BentoCard span={12} title="持仓与已清仓标的">
        {!positions.length && (
          <EmptyState
            title="还没有持仓"
            description="记录首笔买入后，可查看成本和收益。"
            action={<Button variant="primary" size="sm" onClick={() => onTrade("buy", "")}>记录首笔买入</Button>}
          />
        )}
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
            <span className={hint}>
              估值日 {p.valued_on} · 单价 <MoneyText value={p.price_cents} /> · 成本 <MoneyText value={p.cost_cents} /> · 费用 <MoneyText value={p.fees_cents} />
            </span>
            <span className={hint}>
              未实现 <MoneyText signed value={p.unrealized_cents} />
              {p.quantity_micros > 0 && (
                <strong className={`ml-1 tabular-nums ${hidden || !p.unrealized_cents || !p.cost_cents ? "" :
                  p.unrealized_cents > 0 ? "text-[var(--income)]" : "text-[var(--danger)]"}`}>
                  {hidden ? "••••" : p.cost_cents ?
                    (p.unrealized_cents > 0 ? "+" : "") + (p.unrealized_cents / p.cost_cents * 100).toFixed(2) + "%" : "—"}
                </strong>
              )}
              {" · "}已实现 <MoneyText signed value={p.realized_cents} />
            </span>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {(p.quantity_micros ? ["buy", "sell", "price"] as const : ["buy"] as const).map((k) =>
                  <Button key={k} size="sm" variant="soft" onClick={() => onTrade(k, p.symbol)}>{tradeKinds[k]}</Button>)}
              </div>
              {p.quantity_micros > 0 && (
                <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void quickPrice(p) }}>
                  <Input
                    aria-label={`${p.symbol} 最新单价`}
                    className="h-8 w-28 text-xs tabular-nums"
                    inputMode="decimal"
                    placeholder={hidden ? "••••" : (p.price_cents / 100).toFixed(2)}
                    value={drafts[p.symbol] ?? ""}
                    disabled={busy}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [p.symbol]: e.target.value }))}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="accent"
                    aria-label={`保存 ${p.symbol} 单价`}
                    loading={savingSymbol === p.symbol}
                    disabled={busy || !units(drafts[p.symbol] ?? "", 2)}
                  >更新</Button>
                </form>
              )}
            </div>
          </div>
        ))}
        <WriteError message={error} />
      </BentoCard>
      {!!book.events.length && <BentoCard span={12} title="投资记录">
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
