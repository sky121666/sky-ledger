import { useState } from "react"
import { today } from "@/core"
import { Button, DatePicker, Field, Input, ResponsiveModal, SegmentedControl, Select } from "@/components/ui"
import { tradeKinds, useAssetWrite, type AccountContext, type TradeKind } from "./api"
import { units, converted } from "./amounts"
import { CashField, Figure, WriteError, formGrid, hint } from "./AssetFields"

interface Props extends AccountContext {
  initialKind: TradeKind
  initialSymbol: string
  onRefresh: () => void
  onClose: () => void
}

export function PortfolioTradeModal({ account, book, cash, initialKind, initialSymbol, onRefresh, onClose }: Props) {
  const { busy, error, save, changed, reset } = useAssetWrite(book.trade_version)
  const [kind, setKind] = useState<TradeKind>(initialKind)
  const [symbol, setSymbol] = useState(initialSymbol)
  const [qty, setQty] = useState("")
  const [price, setPrice] = useState("")
  const [fee, setFee] = useState("")
  const [on, setOn] = useState(today)
  const [settlement, setCash] = useState(() => String(cash[0]?.id ?? ""))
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

  function select(k: TradeKind, s?: string) {
    setKind(k)
    setSymbol(s ?? (selected?.quantity_micros ? selected.symbol : k === "buy" ? "" : open[0]?.symbol ?? ""))
    setPrice("")
    setQty("")
    setFee("")
  }

  return (
    <ResponsiveModal
      title={marking ? "更新最新市价" : "记录" + tradeKinds[kind]}
      onClose={() => { if (!busy) onClose() }}
    >
      <form inert={busy} className={formGrid} onSubmit={async (e) => {
        e.preventDefault()
        if (!enabled) return
        if (await save("trades", {
          account_id: account.id, version: book.trade_version, kind, occurred_on: on,
          symbol: symbol.trim().toUpperCase(), quantity_micros: quantity, price_cents: unitPrice,
          fee_cents: fees, cash_account_id: marking ? null : Number(settlement),
        })) onClose()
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
        <WriteError message={error} refresh={onRefresh} discard={changed ? () => { reset(); select("buy", "") } : undefined} />
        <Button type="submit" variant="primary" loading={busy} disabled={!enabled}>{marking ? "保存价格" : "记录" + tradeKinds[kind]}</Button>
      </form>
    </ResponsiveModal>
  )
}
