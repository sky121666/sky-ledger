import { useId, useState, type FormEvent } from "react"
import { accountKindLabels, decimal, evalMoneyCents, formatMoney, hasArithmeticOp, todayISO } from "@/core"
import type { Account, AccountType } from "@/types/api"
import { IconPicker } from "@/components/bento"
import { Button, DatePicker, Field, Input, ResponsiveModal, Select } from "@/components/ui"
import { adjustAccount, createAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"

const ACCOUNT_TYPE_OPTIONS = (Object.entries(accountKindLabels) as Array<[AccountType, string]>).map(
  ([value, label]) => ({ value, label }),
)

function parsePreview(raw: string): string | undefined {
  if (!hasArithmeticOp(raw)) return undefined
  try {
    return `= ${formatMoney(evalMoneyCents(raw))}`
  } catch {
    return undefined
  }
}

export function AccountFormModal({ account, onClose }: { account?: Account; onClose: () => void }) {
  const isEdit = Boolean(account)
  const [name, setName] = useState(account?.name ?? "")
  const [type, setType] = useState<AccountType>(account?.type ?? "bank")
  const showCreditLimit = type === "credit" || (isEdit && (account?.credit_limit_cents ?? 0) > 0)
  const [icon, setIcon] = useState(account?.icon ?? "landmark")
  const [initialRaw, setInitialRaw] = useState("0.00")
  const [limitRaw, setLimitRaw] = useState(account ? decimal(account.credit_limit_cents ?? 0) : "0.00")
  const [note, setNote] = useState(account?.note ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const cleanName = name.trim()
    if (!cleanName) return setError("请输入账户名称")
    let limitCents = 0, initialCents = 0
    try {
      if (showCreditLimit) limitCents = evalMoneyCents(limitRaw || "0")
      if (limitCents < 0) throw Error("额度不能为负数")
      if (!isEdit) {
        initialCents = evalMoneyCents(initialRaw || "0")
        if (isLiabilityType(type) && initialCents < 0) throw Error("负债账户初始欠款不能为负数")
      }
    } catch (err) {
      return setError(err instanceof Error ? err.message : "金额格式无效")
    }
    setError("")
    setBusy(true)
    const common = { name: cleanName, type, icon, credit_limit_cents: limitCents, note: note.trim() }
    if (account) await updateAccount(account.id, toAccountUpdatePayload(account, common), onClose)
    else await createAccount({ ...common, initial_balance_cents: initialCents }, onClose)
    setBusy(false)
  }

  const formId = useId()

  return (
    <ResponsiveModal
      title={isEdit ? "编辑账户" : "新增账户"}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>取消</Button>
          <Button form={formId} type="submit" variant="primary" loading={busy}>保存</Button>
        </div>
      }
    >
      <form id={formId} className="grid gap-3.5" onSubmit={handleSubmit}>
        <Field label="名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：招行储蓄卡" />
        </Field>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label="类型">
            <Select value={type} onValueChange={(v) => setType(v as AccountType)} options={ACCOUNT_TYPE_OPTIONS} ariaLabel="账户类型" />
          </Field>
          <Field label="图标">
            <IconPicker value={icon} onChange={setIcon} ariaLabel="账户图标" />
          </Field>
        </div>
        <div className={isEdit || !showCreditLimit ? "grid gap-3 empty:hidden" : "grid grid-cols-2 gap-3 max-sm:grid-cols-1"}>
          {!isEdit && (
            <Field label={isLiabilityType(type) ? "初始欠款" : "初始余额"}>
              <Input value={initialRaw} onChange={(e) => setInitialRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
              {parsePreview(initialRaw) && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{parsePreview(initialRaw)}</span>}
            </Field>
          )}
          {showCreditLimit && (
            <Field label="信用额度">
              <Input value={limitRaw} onChange={(e) => setLimitRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
              {parsePreview(limitRaw) && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{parsePreview(limitRaw)}</span>}
            </Field>
          )}
        </div>
        <Field label="备注">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
        </Field>
        {error && <p className="m-0 text-[12.5px] font-medium text-[var(--danger)]">{error}</p>}
      </form>
    </ResponsiveModal>
  )
}

export function AccountAdjustModal({ account, onClose }: { account: Account; onClose: () => void }) {
  const [targetRaw, setTargetRaw] = useState(decimal(account.balance_cents))
  const [occurredOn, setOccurredOn] = useState(todayISO())
  const [remark, setRemark] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const liability = isLiabilityType(account.type)
  const preview = parsePreview(targetRaw)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    let targetCents = 0
    try {
      targetCents = evalMoneyCents(targetRaw)
      if (liability && targetCents < 0) throw Error("负债账户余额不能为负数")
    } catch (err) {
      return setError(err instanceof Error ? err.message : "金额格式无效")
    }
    if (!occurredOn) return setError("请选择业务日期")
    setError("")
    setBusy(true)
    await adjustAccount(account.id, { target_balance_cents: targetCents, occurred_on: occurredOn, remark: remark.trim() }, onClose)
    setBusy(false)
  }

  const formId = useId()

  return (
    <ResponsiveModal
      title={`校准 · ${account.name}`}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="soft" onClick={onClose}>取消</Button>
          <Button form={formId} type="submit" variant="primary" loading={busy}>确认校准</Button>
        </div>
      }
    >
      <form id={formId} className="grid gap-3.5" onSubmit={handleSubmit}>
        <Field label={liability ? "实际欠款" : "实际余额"}>
          <Input value={targetRaw} onChange={(e) => setTargetRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
          {preview && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{preview}</span>}
        </Field>
        <Field label="业务日期">
          <DatePicker value={occurredOn} onChange={setOccurredOn} ariaLabel="校准业务日期" />
        </Field>
        <Field label="备注">
          <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="可选" />
        </Field>
        {error && <p className="m-0 text-[12.5px] font-medium text-[var(--danger)]">{error}</p>}
      </form>
    </ResponsiveModal>
  )
}
