import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { accountKindLabels, decimal, evalMoneyCents, formatMoney, hasArithmeticOp, todayISO } from "@/core"
import type { Account, AccountType } from "@/types/api"
import { IconPicker } from "@/components/bento"
import { Button, DatePicker, Field, Input, ResponsiveModal, Select } from "@/components/ui"
import { adjustAccount, createAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"

const ACCOUNT_TYPE_OPTIONS = (Object.entries(accountKindLabels) as Array<[AccountType, string]>).map(
  ([value, label]) => ({ value, label }),
)

const QUICK_PRESETS: Array<{ label: string; name: string; type: AccountType; icon: string }> = [
  { label: "支付宝余额", name: "支付宝", type: "wallet", icon: "wallet" },
  { label: "余额宝", name: "余额宝", type: "wallet", icon: "piggy-bank" },
  { label: "微信零钱", name: "微信零钱", type: "wallet", icon: "wallet" },
  { label: "零钱通", name: "零钱通", type: "wallet", icon: "piggy-bank" },
  { label: "花呗", name: "花呗", type: "credit", icon: "credit-card" },
  { label: "储蓄卡", name: "", type: "bank", icon: "landmark" },
  { label: "信用卡", name: "", type: "credit", icon: "credit-card" },
]

function parsePreview(raw: string): string | undefined {
  if (!hasArithmeticOp(raw)) return undefined
  try {
    return `= ${formatMoney(evalMoneyCents(raw))}`
  } catch {
    return undefined
  }
}

function MoreFields({ initiallyOpen = false, summary, children }: {
  initiallyOpen?: boolean
  summary: string
  children: ReactNode
}) {
  const [moreOpen, setMoreOpen] = useState(initiallyOpen)
  return (
    <div>
      <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}
        className="flex min-h-10 w-full cursor-pointer items-center gap-2 text-sm font-medium">
        更多选填
        <span className="ml-auto text-xs text-[var(--muted)]">{summary}</span>
        <ChevronDown size={15} className={moreOpen ? "rotate-180" : undefined} />
      </button>
      <div className="collapse-grid motion-reduce:transition-none" data-open={moreOpen} inert={!moreOpen} aria-hidden={!moreOpen}>
        <div className="collapse-grid-inner">
          <div className="grid gap-3 pt-2">{children}</div>
        </div>
      </div>
    </div>
  )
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
        {!isEdit && (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PRESETS.map((p) => (
              <button key={p.label} type="button"
                onClick={() => { setType(p.type); setIcon(p.icon); if (p.name) setName(p.name) }}
                className="h-7 cursor-pointer rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--slot)]/60 px-2.5 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--edge-strong)] hover:text-[var(--ink)]">
                {p.label}
              </button>
            ))}
          </div>
        )}
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={`${formId}-name`} className="text-[12.5px] font-medium text-[var(--muted)]">名称</label>
          <div className="flex items-center gap-2">
            <IconPicker compact value={icon} onChange={setIcon} ariaLabel="账户图标" />
            <Input id={`${formId}-name`} className="min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="如：招行储蓄卡" />
          </div>
        </div>
        <div className={isEdit ? undefined : "grid grid-cols-2 gap-3 max-sm:grid-cols-1"}>
          <Field label="类型">
            <Select value={type} onValueChange={(v) => setType(v as AccountType)} options={ACCOUNT_TYPE_OPTIONS} ariaLabel="账户类型" />
          </Field>
          {!isEdit && (
            <Field label={isLiabilityType(type) ? "初始欠款" : "初始余额"}>
              <Input value={initialRaw} onChange={(e) => setInitialRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
              {parsePreview(initialRaw) && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{parsePreview(initialRaw)}</span>}
            </Field>
          )}
        </div>
        {showCreditLimit && (
          <Field label="信用额度">
            <Input value={limitRaw} onChange={(e) => setLimitRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
            {parsePreview(limitRaw) && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{parsePreview(limitRaw)}</span>}
          </Field>
        )}
        <MoreFields initiallyOpen={Boolean(account?.note?.trim())} summary={note.trim() ? "含备注" : type === "bank" || type === "credit" ? "尾号 / 备注" : "备注"}>
          <Field label="备注">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
          </Field>
          {(type === "bank" || type === "credit") && (
            <span className="-mt-1.5 text-[11.5px] text-[var(--muted)]">填写 4 位尾号（如 尾号1234），导入支付宝 / 微信账单时自动匹配到卡</span>
          )}
        </MoreFields>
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
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const liability = isLiabilityType(account.type)
  const preview = parsePreview(targetRaw)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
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
    await adjustAccount(account.id, { target_balance_cents: targetCents, occurred_on: occurredOn, remark: remark.trim() }, () => {
      if (mountedRef.current) onClose()
    })
    if (mountedRef.current) setBusy(false)
  }

  const formId = useId()

  return (
    <ResponsiveModal
      title={`校准 · ${account.name}`}
      onClose={() => { if (!busy) onClose() }}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="soft" disabled={busy} onClick={onClose}>取消</Button>
          <Button form={formId} type="submit" variant="primary" loading={busy}>确认校准</Button>
        </div>
      }
    >
      <form id={formId} className="grid gap-3.5" onSubmit={handleSubmit}>
        <Field label={liability ? "实际欠款" : "实际余额"}>
          <Input value={targetRaw} onChange={(e) => setTargetRaw(e.target.value)} inputMode="decimal" placeholder="0.00" />
          {preview && <span className="text-[12px] font-medium tabular-nums text-[var(--accent-ink)]">{preview}</span>}
        </Field>
        <MoreFields summary={`${occurredOn} · ${remark.trim() ? "含备注" : "备注"}`}>
          <Field label="业务日期">
            <DatePicker value={occurredOn} onChange={setOccurredOn} ariaLabel="校准业务日期" />
          </Field>
          <Field label="备注">
            <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="可选" />
          </Field>
        </MoreFields>
        {error && <p className="m-0 text-[12.5px] font-medium text-[var(--danger)]">{error}</p>}
      </form>
    </ResponsiveModal>
  )
}
