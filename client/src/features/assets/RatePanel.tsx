import { useState } from "react"
import { Pencil, RefreshCw, Trash2 } from "lucide-react"
import { today } from "@/core"
import { BentoCard, BentoGrid } from "@/components/bento"
import { Button, DatePicker, EmptyState, Field, Input, useConfirm } from "@/components/ui"
import { fetchLiveRates, type Rate, type Rates, useAssetWrite } from "./api"
import { scaled, units } from "./amounts"
import { WriteError, formGrid, hint, rowStyle } from "./AssetFields"

const quickCurrencies = ["USD", "HKD", "JPY", "EUR", "GBP"] as const

export function RatePanel({ rates, select }: { rates: Rates; select: (rate: Rate) => void }) {
  const confirm = useConfirm()
  const { busy, error, save } = useAssetWrite()
  const [editing, setEditing] = useState<Rate>()
  const [currency, setCurrency] = useState("")
  const [rate, setRate] = useState("")
  const [on, setOn] = useState(today)
  const [source, setSource] = useState("")
  const [fetching, setFetching] = useState(false)
  const [liveError, setLiveError] = useState("")
  const value = units(rate, 8)
  const validCurrency = /^[A-Z]{3}$/.test(currency) && currency !== rates.base_currency
  const valid = validCurrency && !!value && !!source.trim()
  const edit = (r?: Rate) => {
    setEditing(r)
    setCurrency(r?.currency ?? "")
    setRate(r ? scaled(r.rate_e8) : "")
    setOn(r?.rate_on ?? today())
    setSource(r?.source ?? "")
    setLiveError("")
  }
  async function loadReferenceRate() {
    const target = validCurrency ? currency : "USD"
    if (!validCurrency) setCurrency(target)
    setFetching(true)
    setLiveError("")
    try {
      const data = await fetchLiveRates(rates.base_currency)
      const rateE8 = data.rates?.[target]
      if (!rateE8) {
        setLiveError(`未找到 ${target} 的参考汇率，可手动输入`)
        return
      }
      setRate(scaled(rateE8))
      setSource("公开参考汇率")
      setOn(today())
    } catch (e) {
      setLiveError(e instanceof Error ? e.message : "暂时无法获取参考汇率，请手动输入")
    } finally {
      setFetching(false)
    }
  }
  async function remove(r: Rate) {
    if (!await confirm({ title: "删除这条 " + r.currency + " 汇率？", description: "已入账交易仍保留当时使用的汇率。", destructive: true, confirmLabel: "删除" })) return
    if (await save("rates/" + r.id + "?version=" + r.version, undefined, "DELETE") && editing?.id === r.id) edit()
  }
  return (
    <BentoGrid>
      <BentoCard span={5} title={editing ? "编辑汇率" : "新增汇率"}>
        <form className={formGrid} onSubmit={async (e) => {
          e.preventDefault()
          if (!valid) return
          const body = { currency, rate_e8: value, rate_on: on, source: source.trim(), version: editing?.version ?? 0 }
          if (await save(editing ? "rates/" + editing.id : "rates", body, editing ? "PUT" : "POST")) edit()
        }}>
          <p className={hint}>每 1 单位原币可兑换多少 {rates.base_currency}。修改仅影响之后选用该汇率的记录。</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {quickCurrencies.filter((code) => code !== rates.base_currency).map((code) => (
              <Button key={code} type="button" size="sm" variant={currency === code ? "accent" : "soft"}
                aria-pressed={currency === code} disabled={busy || fetching}
                onClick={() => { setCurrency(code); setLiveError("") }}>
                {code}
              </Button>
            ))}
            <Button type="button" size="sm" variant="soft" loading={fetching} disabled={busy}
              onClick={() => void loadReferenceRate()}>
              <RefreshCw size={13} />获取参考汇率
            </Button>
          </div>
          {liveError && <span role="alert" className="text-xs text-[var(--danger)]">{liveError}</span>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="原币代码" error={currency && currency === rates.base_currency ? "请填写外币代码" : undefined}>
              <Input placeholder="USD" autoCapitalize="characters" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
            </Field>
            <Field label="汇率日期"><DatePicker ariaLabel="汇率日期" value={on} onChange={setOn} /></Field>
          </div>
          <Field label="汇率" error={rate && !value ? "请输入正数，最多 8 位小数" : undefined}>
            <Input placeholder="最多 8 位小数" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Field label="来源">
            <Input placeholder="例如 银行柜台" maxLength={80} value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
          <WriteError message={error} />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!valid}>保存汇率</Button>
            {editing && <Button disabled={busy} onClick={() => edit()}>取消编辑</Button>}
          </div>
        </form>
      </BentoCard>
      <BentoCard span={7} title="手动汇率">
        {!rates.items.length && <EmptyState size="card" title="还没有汇率" />}
        {rates.items.map((r) => (
          <div key={r.id} className={rowStyle}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>1 {r.currency} = {scaled(r.rate_e8)} {rates.base_currency}</strong>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="soft" disabled={busy} onClick={() => select(r)}>用此汇率</Button>
                <Button size="icon" variant="icon" disabled={busy} onClick={() => edit(r)} aria-label={"编辑 " + r.currency + " 汇率"}><Pencil size={15} /></Button>
                <Button size="icon" variant="icon" disabled={busy} onClick={() => void remove(r)} aria-label={"删除 " + r.currency + " 汇率"}><Trash2 size={15} /></Button>
              </div>
            </div>
            <span className={hint}>{r.rate_on} · {r.source}</span>
          </div>
        ))}
      </BentoCard>
    </BentoGrid>
  )
}
