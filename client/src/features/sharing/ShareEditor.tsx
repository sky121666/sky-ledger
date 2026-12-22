import { useState } from "react"
import { Plus, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button, Card, CardTitle, Input, SegmentedControl } from "@/components/ui"
import { cents, decimal, useApp } from "@/core"
import { useIsMobile } from "@/lib/useScrollFold"
import { modes, type Detail, type Mode, type Writer } from "./api"

type Draft = { name: string; amount: string; received: number }

export function readAmount(value: string) {
  try { return cents(value) } catch { return 0 }
}

export function sharePreview(basis: number, mode: Mode, rows: Draft[]) {
  const count = rows.length + 1
  const amounts = rows.map((row, i) => mode === "equal"
    ? Math.floor(basis / count) + (i + 1 < basis % count ? 1 : 0)
    : readAmount(row.amount))
  let self = basis
  const seen = new Set<string>()
  let error = ""
  for (const [i, row] of rows.entries()) {
    const key = row.name.trim().toLowerCase()
    if (!key || key === "本人" || seen.has(key)) error ||= "请填写不同的付款方名称，本人已计入"
    seen.add(key)
    if (amounts[i] <= 0) error ||= mode === "equal" ? "每人至少分到 1 分，请减少人数" : "请填写正数金额，最多两位小数"
    else if (amounts[i] < row.received) error ||= "应收不能少于该对象已付金额"
    else if (amounts[i] > self) error ||= "应收合计超过可分摊金额"
    else self -= amounts[i]
  }
  return { amounts, self, error }
}

export function ShareEditor({ detail, writer, close }: { detail: Detail; writer: Writer; close: () => void }) {
  const { plan, basis_cents: basis } = detail
  const { prefs } = useApp()
  const mobile = useIsMobile()
  const [revealed, setRevealed] = useState(false)
  const [mode, setMode] = useState<Mode>(plan?.mode ?? "reimbursement")
  const [rows, setRows] = useState<Draft[]>(() => plan?.participants.map((m) =>
    ({ name: m.name, amount: decimal(m.amount_cents), received: m.received_cents }))
    ?? [{ name: "", amount: decimal(basis), received: 0 }])
  const [attempted, setAttempted] = useState(false)
  const { amounts, self, error } = sharePreview(basis, mode, rows)
  const equal = mode === "equal"
  const masked = prefs.hide_amounts && !revealed && !equal
  function edit(i: number, change: Partial<Draft>) {
    setRows(rows.map((item, index) => i === index ? { ...item, ...change } : item))
  }
  function changeMode(next: Mode) {
    if (equal) setRows(rows.map((row, i) => ({ ...row, amount: decimal(amounts[i]) })))
    setMode(next)
    setAttempted(false)
  }
  async function save() {
    setAttempted(true)
    if (error) return
    const participants = rows.map((row, i) => ({ name: row.name.trim(), amount_cents: equal ? 0 : amounts[i] }))
    if (await writer.submit({ action: "save", data: { mode, participants } })) close()
  }
  const actions = <div className="flex flex-wrap justify-end gap-2">
    {plan && <Button variant="soft" disabled={writer.busy} onClick={close}>放弃修改</Button>}
    <Button variant="primary" disabled={masked} loading={writer.busy} onClick={save}>保存计划</Button>
  </div>
  const feedback = <>
    {error && attempted && <div role="alert" className="text-sm text-[var(--danger)]">{error}</div>}
    {writer.error && <div role="alert" className="text-sm text-[var(--danger)]">{writer.error}</div>}
  </>
  return <Card className="gap-4 max-md:gap-3">
    <div className="sky-share-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{plan ? "调整计划" : "新建计划"}</CardTitle>
        {mobile && actions}
      </div>
      {mobile && feedback}
    </div>
    <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0 max-md:gap-3" disabled={writer.busy}>
      <SegmentedControl value={mode} items={modes} onChange={changeMode} className="justify-self-start" />
      <div className="text-xs leading-relaxed text-[var(--muted)]">
        {equal ? `含本人共 ${rows.length + 1} 人。余分从本人开始，再按名单顺序每人加 1 分。`
          : "填写各方应付金额，剩余部分由本人承担。保存计划不会改变余额。"}
      </div>
      <div className="grid gap-2">
        <div className="flex items-center justify-between text-xs text-[var(--muted)]">
          <span>{mode === "reimbursement" ? "报销方" : "付款方"}</span><span>应收金额（元）</span>
        </div>
        {masked && <Button variant="soft" onClick={() => setRevealed(true)}>查看并填写应收金额</Button>}
        {rows.map((row, i) => <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto] items-center gap-2">
          <Input aria-label={`付款方 ${i + 1}`} placeholder={mode === "reimbursement" ? "单位名称" : "姓名或称呼"}
            value={row.name} maxLength={40} disabled={!!row.received} onChange={(e) => edit(i, { name: e.target.value })} />
          {equal || masked ? <MoneyText value={amounts[i]} className="text-right text-sm" /> :
            <Input aria-label={`应收金额 ${i + 1}`} inputMode="decimal" placeholder="0.00"
              value={row.amount} onChange={(e) => edit(i, { amount: e.target.value })} />}
          <Button size="icon-sm" variant="icon" aria-label={`移除付款方 ${i + 1}`}
            disabled={rows.length === 1 || !!row.received} onClick={() => setRows(rows.filter((_, n) => n !== i))}><X size={15} /></Button>
        </div>)}
        <Button className="justify-self-start" variant="ghost" disabled={rows.length >= 99}
          onClick={() => setRows([...rows, { name: "", amount: "", received: 0 }])}><Plus size={15} />添加付款方</Button>
      </div>
      <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-[var(--slot)] p-3 text-sm max-md:py-2">
        <span>应收合计 <MoneyText value={error && !equal ? null : basis - self} /></span>
        <span>本人承担 <MoneyText value={error && !equal ? null : self} /></span>
      </div>
      {!mobile && <>{feedback}{actions}</>}
    </fieldset>
  </Card>
}
