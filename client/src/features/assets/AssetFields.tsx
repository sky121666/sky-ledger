import { Link } from "react-router-dom"
import { Button, Field, Select, buttonVariants } from "@/components/ui"
import { MoneyText } from "@/components/bento"
import { accountOptions } from "./api"
import type { Account } from "@/types/api"

export const hint = "text-[13px] leading-relaxed text-[var(--muted)]"
export const formGrid = "grid min-w-0 gap-4"
export const rowStyle = "grid min-w-0 gap-1.5 py-3 text-sm wrap-anywhere"

export function CashField({ cash, value, set }: { cash: Account[]; value: string; set: (s: string) => void }) {
  if (!cash.length) return <p className={hint}>需要另一个资产账户结算。<Link to="/accounts">去添加账户</Link></p>
  const missing = !!value && !cash.some(a => String(a.id) === value)
  return (
    <Field label="结算账户" error={missing ? "原结算账户已不可用，请重新选择" : undefined}>
      <Select ariaLabel="结算账户" value={missing ? "" : value} onValueChange={id => { if (id) set(id) }} options={accountOptions(cash)} />
    </Field>
  )
}

export function EntryLink({ id }: { id: number | null }) {
  return id && <Link to={"/tools/history?tx=" + id} className={buttonVariants({ variant: "soft", size: "sm" })}>流水 #{id}</Link>
}

export function WriteError({ message, discard, refresh }: { message: string; discard?: () => void; refresh?: () => void }) {
  if (discard) return (
    <div role="alert" className="grid justify-items-start gap-2 text-sm text-[var(--warn)]">
      资产记录已更新，请先核对是否已入账。为避免重复记账，请清空旧草稿后再填写。
      <Button variant="soft" onClick={discard}>清空草稿</Button>
    </div>
  )
  if (!message) return null
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--danger)]">
      <span>{message}</span>
      {refresh && <Button type="button" size="sm" variant="soft" onClick={refresh}>刷新资产</Button>}
    </div>
  )
}

export function Figure({ label, value, signed }: { label: string; value: number; signed?: boolean }) {
  return <div className="grid gap-1 text-[15px] break-all"><span className={hint}>{label}</span><MoneyText value={value} signed={signed} /></div>
}
