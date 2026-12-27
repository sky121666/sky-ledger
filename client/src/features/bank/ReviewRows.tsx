import { useState } from "react"
import { Badge, Button, Input } from "@/components/ui"
import { MoneyText, Pager } from "@/components/bento"
import { types } from "@/core"
import type { Account } from "@/types/api"
import type { BankLine, BankTx, Choice, Choices, LineAccounts, Report } from "./api"

function channelName(channel?: string) {
  if (channel === "wechat") return "微信"
  if (channel === "alipay") return "支付宝"
  return ""
}

function source(tx: BankTx) {
  if (tx.source === "wechat") return "微信"
  if (tx.source === "alipay") return "支付宝"
  if (tx.source.startsWith("bank:")) return "银行"
  return tx.source || "手记"
}

function txText(tx: BankTx) {
  return [`#${tx.id}`, source(tx), tx.occurred_on, tx.remark, tx.reference].filter(Boolean).join(" · ")
}

const statuses = { matched: "推荐匹配", missing: "疑似漏记", duplicate: "疑似重复" }
const filters = { all: "银行明细", matched: "推荐匹配", missing: "漏记", duplicate: "重复", extra: "多记", previous: "往期已关联" }
type Filter = keyof typeof filters
type Props = {
  report: Report
  accounts?: Account[]
  choices: Choices
  lineAccounts?: LineAccounts
  onChange: (line: number, choice: Choice) => void
  onAccountChange?: (line: number, accountId: number) => void
  onRelease: (tx: number) => void
}
const size = 10

function Candidates({ line, txs, used, choose }: { line: BankLine, txs: BankTx[], used: Set<number>, choose: (tx: number) => void }) {
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const date = Date.parse(line.occurred_on)
  const candidates = txs.filter((tx) => !tx.prior_report_id && !used.has(tx.id) && line.type === tx.type &&
    line.amount_cents === tx.amount_cents && Math.abs(date - Date.parse(tx.occurred_on)) <= 3 * 86400000 &&
    txText(tx).toLowerCase().includes(q.trim().toLowerCase()))
  return <div className="grid gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 md:col-span-2">
    <span className="text-xs">仅列出同方向、同金额、相差不超过 3 天且未分配的流水。更换匹配时可先将另一行设为忽略。</span>
    <Input aria-label="搜索可关联流水" placeholder="搜索流水编号、来源或摘要" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
    {!candidates.length && <span className="text-[var(--muted)]">没有符合条件的可关联流水</span>}
    {candidates.slice((page - 1) * size, page * size).map((tx) => (
      <button key={tx.id} type="button" className="cursor-pointer rounded-[var(--radius-chip)] bg-[var(--card)] p-2 text-left break-all hover:text-[var(--accent-ink)]"
        onClick={() => choose(tx.id)}>关联 {txText(tx)}</button>
    ))}
    <Pager page={page} size={size} total={candidates.length} onChange={setPage} />
  </div>
}

export function ReviewRows({ report, accounts, choices, lineAccounts, onChange, onAccountChange, onRelease }: Props) {
  const [filter, setFilter] = useState<Filter>("all")
  const [page, setPage] = useState(1)
  const [linking, setLinking] = useState<number>()
  const used = new Set(Object.values(choices).filter((v): v is number => typeof v === "number"))
  const byID = new Map(report.transactions.map((t) => [t.id, t]))
  const extra = report.transactions.filter((t) => !used.has(t.id) && !t.prior_report_id)
  const filtered = report.lines.filter((ln) => filter === "all" || ln.status === filter)
  const others = filter === "extra" ? extra.filter((t) => t.status !== "duplicate")
    : filter === "previous" ? report.transactions.filter((t) => t.prior_report_id)
      : filter === "duplicate" ? extra.filter((t) => t.status === "duplicate") : []
  const counts = {
    all: report.lines.length, matched: report.lines.filter((ln) => ln.status === "matched").length,
    missing: report.lines.filter((ln) => ln.status === "missing").length,
    duplicate: report.lines.filter((ln) => ln.status === "duplicate").length + extra.filter((t) => t.status === "duplicate").length,
    extra: extra.filter((t) => t.status !== "duplicate").length, previous: report.transactions.filter((t) => t.prior_report_id).length,
  }
  const total = filtered.length + others.length
  const current = Math.min(page, Math.max(Math.ceil(total / size), 1))
  const offset = (current - 1) * size
  return <>
    <div className="flex flex-wrap gap-2">
      {(Object.keys(filters) as Filter[]).map((key) => (
        <Button key={key} size="sm" variant={filter === key ? "accent" : "soft"} aria-pressed={filter === key}
          onClick={() => { setFilter(key); setPage(1); setLinking(undefined) }}>{filters[key]} {counts[key]}</Button>
      ))}
    </div>
    {!!others.length && <span className="text-xs text-[var(--muted)]">账本已有流水仅供核实。对账不会修改或删除这些记录。</span>}
    {!total && <span className="py-4 text-center text-[var(--muted)]">这一组没有记录</span>}
    <div className="space-y-1">
      {filtered.slice(offset, offset + size).map((ln) => {
        const no = ln.line_no
        const action = choices[no]
        const selected = typeof action === "number" ? byID.get(action) : undefined
        const choose = (v: Choice) => { onChange(no, v); setLinking(undefined) }
        const targetId = lineAccounts?.[no] ?? ln.account_id ?? ln.suggested_account_id ?? report.account_id
        const showRouting = Boolean(ln.payment_method || ln.payment_channel || targetId !== report.account_id)
        const methodBadge = [channelName(ln.payment_channel), ln.payment_method].filter(Boolean).join(" · ")
        const targetName = accounts?.find((a) => a.id === targetId)?.name
        return <article key={no} className="grid min-w-0 items-center gap-3 py-4 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 gap-1.5 break-all">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={ln.locked ? "neutral" : "accent"}>{ln.locked ? "重复拦截" : statuses[ln.status]}</Badge>
              <span>{ln.occurred_on} · {types[ln.type]} <MoneyText value={ln.amount_cents} /></span>
              <span className="text-xs text-[var(--muted)]">第 {no} 行</span>
            </div>
            <strong>{ln.remark || "无摘要"}{ln.reference && ` · ${ln.reference}`}</strong>
            {showRouting && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {methodBadge && <Badge tone="neutral">{methodBadge}</Badge>}
                {!report.id && !ln.locked && accounts && accounts.length > 0 && onAccountChange ? (
                  <label className="inline-flex items-center gap-1.5 text-[var(--muted)]">
                    <span>入账账户</span>
                    <select
                      aria-label={`第 ${no} 行入账账户`}
                      value={String(targetId)}
                      onChange={(e) => onAccountChange(no, Number(e.target.value))}
                      className="rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 text-xs text-[var(--ink)]"
                    >
                      {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                    </select>
                  </label>
                ) : targetId !== report.account_id ? (
                  <span className="text-[var(--muted)]">入账账户：{targetName || `#${targetId}`}</span>
                ) : null}
              </div>
            )}
            <span className="text-xs leading-relaxed text-[var(--muted)]">{ln.reason}{ln.recommended_id && ` · 推荐 #${ln.recommended_id}`}</span>
            {selected && <span className="text-[var(--accent-ink)]">{report.id ? "已关联" : "将关联"} {txText(selected)}</span>}
            {action === "create" && <span className="text-[var(--accent-ink)]">{report.id ? `已补录 #${ln.transaction_id}` : "将补录"} · {ln.category_name || "未分类"}</span>}
            {action === "ignore" && <span className="text-xs">{report.id ? "已忽略" : "本次忽略"}</span>}
            {ln.released_at && <span>已于 {new Date(ln.released_at).toLocaleString()} 解除关联</span>}
          </div>
          {!report.id && !ln.locked && <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={typeof action === "number" ? "accent" : "soft"}
              aria-label={`第 ${no} 行关联流水`} aria-expanded={linking === no}
              onClick={() => setLinking(linking === no ? undefined : no)}>关联流水</Button>
            {(["create", "ignore"] as const).map((v) => (
              <Button key={v} size="sm" aria-pressed={action === v} variant={action === v ? "accent" : "soft"}
                aria-label={`第 ${no} 行${v === "create" ? "补录" : "忽略"}`} onClick={() => choose(v)}>{v === "create" ? "补录" : "忽略"}</Button>
            ))}
          </div>}
          {!!report.id && !!ln.transaction_id && !ln.released_at && ln.action !== "ignore" &&
            <Button size="sm" variant="soft" onClick={() => onRelease(ln.transaction_id!)}>解除关联</Button>}
          {linking === no && <Candidates line={ln} txs={report.transactions} used={used} choose={choose} />}
        </article>
      })}
      {others.slice(Math.max(0, offset - filtered.length), Math.max(0, offset + size - filtered.length)).map((tx) => (
        <div key={tx.id} className="grid gap-1 py-3 break-all">
          <span>{tx.prior_report_id ? `已在 #${tx.prior_report_id} 对账` : tx.status === "duplicate" ? "账本疑似重复" : "账本疑似多记"} · {types[tx.type]} <MoneyText value={tx.amount_cents} /></span>
          <span className="text-[var(--muted)]">{txText(tx)}</span>
        </div>
      ))}
    </div>
    <Pager page={current} total={total} size={size} onChange={(p) => { setPage(p); setLinking(undefined) }} />
  </>
}
