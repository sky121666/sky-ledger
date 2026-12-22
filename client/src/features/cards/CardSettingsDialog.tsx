import { useState, type FormEvent } from "react"
import { cents, decimal, notify, useApp } from "@/core"
import { Button, Field, Input, ResponsiveModal } from "@/components/ui"
import { useSaveSettings, type CardSettings } from "./api"

function amount(raw: string) {
  const value = cents(raw)
  if (value < 0) throw Error("金额和比例不能为负")
  return value
}

export function CardSettingsDialog({ accountId, initial, close }: {
  accountId: number
  initial: CardSettings
  close: () => void
}) {
  const save = useSaveSettings(accountId)
  const hidden = useApp().prefs.hide_amounts
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const get = (name: string) => String(form.get(name) ?? "").trim()
    try {
      const rate = amount(get("rate"))
      const floor = hidden ? initial.minimum_floor_cents : amount(get("floor"))
      if (rate > 10000) throw Error("最低还款比例不能超过 100%")
      if (!rate && !floor) throw Error("最低还款比例和保底金额至少填写一项正值")
      const manual = get("manual")
      const body = {
        version: initial.version, statement_day: Number(get("cutoff")), due_day: Number(get("due")),
        minimum_bps: rate, minimum_floor_cents: floor,
        opening_cents: hidden ? initial.opening_cents : amount(get("opening")),
        manual_minimum_cents: hidden ? initial.manual_minimum_cents : manual ? amount(manual) : null,
      }
      setError("")
      setBusy(true)
      await save(body)
      notify("账单设置已保存")
      close()
    } catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : "保存失败，请重试")
    }
  }

  return (
    <ResponsiveModal title="账单设置" onClose={() => { if (!busy) close() }}>
      <form className="grid gap-3 text-[12.5px] leading-relaxed text-[var(--muted)]" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="每月账单日">
            <Input required type="number" min={1} max={31} name="cutoff" defaultValue={initial.statement_day} />
          </Field>
          <Field label="每月还款日">
            <Input required type="number" min={1} max={31} name="due" defaultValue={initial.due_day} />
          </Field>
        </div>
        <p>账单日当天计入本期。短月取月末，还款日取出账之后的第一个约定日。</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="最低还款比例（%）">
            <Input required inputMode="decimal" name="rate" defaultValue={decimal(initial.minimum_bps)} />
          </Field>
          {!hidden && (
            <Field label="保底金额（元）">
              <Input required inputMode="decimal" name="floor" defaultValue={decimal(initial.minimum_floor_cents)} />
            </Field>
          )}
        </div>
        <p>按比例向上取整到分，与保底金额取较大值。若每月固定还款，比例填 0，金额填在保底栏。</p>
        {hidden ? <p>金额已隐藏。请先取消隐藏，再修改保底、手填最低额或期初欠款。</p> : (
          <>
            <Field label="本期银行最低还款额（元，可选）">
              <Input inputMode="decimal" name="manual" placeholder="留空按规则估算"
                defaultValue={initial.manual_minimum_cents == null ? "" : decimal(initial.manual_minimum_cents)} />
            </Field>
            <p>填写银行账单列出的原始最低额，仅覆盖本期，最多取已出账金额。系统会再扣除已还和抵扣。</p>
            <Field label="期初欠款（元）">
              <Input required inputMode="decimal" name="opening" defaultValue={decimal(initial.opening_cents)} />
            </Field>
            <p>填首笔流水之前的欠款，默认沿用账户初始余额。修改仅影响本卡账单估算，账户余额保持不变。</p>
          </>
        )}
        {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
        <div className="mt-1 flex justify-end gap-2">
          <Button variant="soft" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" variant="primary" loading={busy}>保存设置</Button>
        </div>
      </form>
    </ResponsiveModal>
  )
}
