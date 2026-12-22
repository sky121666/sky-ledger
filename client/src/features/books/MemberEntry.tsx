import { useId, useState } from "react"
import { Button, DatePicker, Field, Input, ResponsiveModal, SegmentedControl, Select, useConfirm } from "@/components/ui"
import { client, evalMoneyCents, makeIdempotencyKey, todayISO, txTypeLabels, useApiQuery } from "@/core"
import { api } from "@/platform/bridge"
import type { Account, AccountsResponse, Category, ListResponse, OutboxPayload, Transaction, TxType } from "@/types/api"
import { useAction } from "./api"

const uncertainNotice = "网络中断，尚未确认是否入账。请联网后用原内容重试，或关闭后核对流水。"

function options(rows: { name: string; id: number }[]) {
  return rows.map(({ name, id }) => ({ label: name, value: String(id) }))
}

export function MemberEntry({ accounts, refresh, close, saved }: {
  accounts: Account[]
  refresh?: { run: () => Promise<Account[] | undefined>; busy: boolean; failed: boolean }
  close: () => void
  saved: (date: string) => void
}) {
  const formId = useId()
  const confirm = useConfirm()
  const [initial] = useState(() => ({ from: String(accounts[0]?.id ?? ""), date: todayISO() }))
  const [type, setType] = useState<TxType>("expense")
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState("")
  const [category, setCategory] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(initial.date)
  const [remark, setRemark] = useState("")
  const [key] = useState(makeIdempotencyKey)
  const [uncertain, setUncertain] = useState<OutboxPayload>()
  const categories = useApiQuery<ListResponse<Category>>(type === "transfer" ? "" : `categories?type=${type}`)
  const { busy, run, error, clearError } = useAction()
  // 只隐藏失效的选择，保留原 ID。刷新不能将草稿或待核对的交易移到列表首项。
  const fromAvailable = accounts.some(a => a.id === Number(from))
  const toUnavailable = type === "transfer" && !!to && !accounts.some(a => a.id === Number(to))
  const transferUnavailable = type === "transfer" && accounts.length < 2
  const blocked = !fromAvailable || toUnavailable || transferUnavailable

  function accountNotice() {
    if (uncertain) return "尚未确认是否入账。原账户已不可用，请核对流水，恢复原账户后可重试。"
    if (!accounts.length) return "暂无可用账户。草稿已保留，请联系账本所有者恢复或添加账户。"
    if (transferUnavailable) return "转账需要至少两个可用账户，请联系账本所有者添加账户。"
    if (!fromAvailable) return "原账户已不可用，请重新选择账户。"
    return "原转入账户已不可用，请重新选择转入账户。"
  }

  async function requestClose() {
    if (busy) return
    const changed = amount.trim() || remark.trim() || category || to ||
      type !== "expense" || from !== initial.from || date !== initial.date
    if (!changed && !uncertain) return close()
    if (await confirm({
      title: uncertain ? "关闭待核对的记录？" : "丢弃未保存的草稿？",
      description: uncertain
        ? "这笔交易可能已入账。关闭后将丢弃草稿，请先核对流水，确认未入账后再记。"
        : "关闭后将丢弃已填写的内容，无法恢复。",
      cancelLabel: uncertain ? "保留草稿" : "继续编辑",
      confirmLabel: "丢弃草稿",
      destructive: true,
    })) close()
  }

  function changeAmount(next: string) {
    if (busy || uncertain) return
    clearError()
    setAmount(next)
  }

  function changeType(next: TxType) {
    if (busy || uncertain || next === type) return
    clearError()
    setType(next)
    setCategory("")
  }

  async function submit() {
    const cents = evalMoneyCents(amount)
    if (cents <= 0) throw Error("金额必须大于零")
    const body = uncertain ?? {
      type, amount_cents: cents, occurred_on: date, remark: remark.trim(), account_id: Number(from),
      to_account_id: type === "transfer" ? Number(to) : null,
      category_id: type === "transfer" || !category ? null : Number(category), tags: [], exclude_from_stats: false,
    }
    // 查询结果可能已更新，React 还没重新渲染。按实际发送的账户复查，包括待核对重试。
    const latest = client.getQueryData<AccountsResponse>(["accounts"])
    const current = latest ? latest.items ?? [] : accounts
    const available = (id?: number | null, rows = current) => rows.some(a => a.id === id && !a.is_archived)
    if (!available(body.account_id)) throw Error("请选择账户")
    if (body.type === "transfer" && (body.to_account_id === body.account_id || !available(body.to_account_id))) {
      throw Error("请选择不同的转入账户")
    }
    let result: Transaction
    try {
      result = await api("transactions", "POST", body, key)
    } catch (e) {
      if (!(e instanceof TypeError)) {
        // 只有 409 且本次刷新确认原账户失效时才由账户提示接管，保留其他拒绝原因。
        const refreshed = refresh?.run()
        if (e instanceof Error && "httpStatus" in e && e.httpStatus === 409) {
          const rows = await refreshed
          if (rows && (!available(body.account_id, rows) || (body.type === "transfer" && !available(body.to_account_id, rows)))) {
            if (uncertain) throw Error(uncertainNotice)
            return
          }
        }
        throw e
      }
      setUncertain(body)
      throw Error(uncertainNotice)
    }
    saved(result.occurred_on || date)
  }

  return (
    <ResponsiveModal title="记一笔" onClose={requestClose} className="w-[min(94vw,480px)]" iosSafeArea
      footer={<div className="grid gap-2">
        {blocked ? (
          <div className="flex items-center gap-2">
            <p role="status" className="flex-1 text-sm text-[var(--muted)]">
              {accountNotice()}{refresh?.failed && "刷新失败，请联网重试。"}
            </p>
            {refresh && <Button size="sm" onClick={refresh.run} loading={refresh.busy} disabled={busy}>刷新账户</Button>}
          </div>
        ) : error && <p role="alert" className="max-h-16 overflow-y-auto text-sm text-[var(--danger)]">{error}</p>}
        <Button type="submit" form={formId} variant="primary" loading={busy} disabled={blocked}>
          {uncertain ? "按原内容重试" : "保存"}
        </Button>
      </div>}>
      <form id={formId} onSubmit={event => { event.preventDefault(); if (!blocked) void run(submit) }}>
        <div className="grid gap-3" inert={busy || !!uncertain}>
          <SegmentedControl items={txTypeLabels} value={type} onChange={changeType} />
          <Field label="金额（元）">
            <Input required inputMode="decimal" placeholder="0.00" value={amount} onChange={e => changeAmount(e.target.value)} />
          </Field>
          <Field label={type === "transfer" ? "转出账户" : "账户"}>
            <Select value={fromAvailable ? from : ""} options={options(accounts)} disabled={!accounts.length} ariaLabel="账户"
              onValueChange={v => { clearError(); setFrom(v); if (v === to) setTo("") }} />
          </Field>
          {type === "transfer" ? (
            !transferUnavailable && <Field label="转入账户">
              <Select value={toUnavailable ? "" : to} options={options(accounts.filter(a => a.id !== Number(from)))} ariaLabel="转入账户"
                onValueChange={v => { clearError(); setTo(v) }} />
            </Field>
          ) : (
            <Field label="分类" error={categories.error?.message}>
              <Select value={category || "none"} options={[{ value: "none", label: "未分类" }, ...options(categories.data?.items ?? [])]}
                ariaLabel="分类" onValueChange={v => setCategory(v === "none" ? "" : v)} disabled={categories.isFetching} />
            </Field>
          )}
          <Field label="日期"><DatePicker value={date} onChange={setDate} ariaLabel="日期" /></Field>
          <Field label="备注"><Input value={remark} maxLength={200} onChange={e => setRemark(e.target.value)} /></Field>
        </div>
      </form>
    </ResponsiveModal>
  )
}
