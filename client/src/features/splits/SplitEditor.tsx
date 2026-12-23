import { Allocation } from "./Allocation"
import { useState } from "react"
import { ArrowLeftRight, Check, Plus, Trash2 } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { BentoCard, MoneyText } from "@/components/bento"
import { Button, Input, Select, useConfirm } from "@/components/ui"
import { decimal, invalidateDomainQueries, notify } from "@/core"
import { useSyncStatus } from "@/platform/syncQueue"
import type { Category } from "@/types/api"
import { detailKey, isPending, saveSplits, type Detail } from "./api"
import { checkParts, divide, newParts, type Part } from "./draft"

interface Props {
  detail: Detail
  categories: Category[]
  refresh: () => Promise<Detail>
  choose: () => void
}

export function SplitEditor({ detail, categories, refresh, choose }: Props) {
  const confirmChange = useConfirm()
  const client = useQueryClient()
  const queue = useSyncStatus()
  // Keep the draft and the version that produced it together. A background
  // request must never silently rebase a local edit onto someone else's data.
  const [base, setBase] = useState(detail)
  const [parts, setParts] = useState(() => newParts(detail))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const tx = base.transaction
  const editing = base.items.length > 0
  const dirty = JSON.stringify(parts) !== JSON.stringify(newParts(base))
  const stale = tx.updated_at !== detail.transaction.updated_at ||
    JSON.stringify(base.refund_versions) !== JSON.stringify(detail.refund_versions)
  const pending = isPending(base, queue.items)
  const { remaining, issue, items, empty } = checkParts(parts, tx.amount_cents)
  const picked = new Set(parts.map((p) => p.category))
  const missing = parts.some((p) => p.category && !categories.some((c) => String(c.id) === p.category))
  const canAdd = parts.length < Math.min(100, tx.amount_cents, categories.length)

  function update(index: number, patch: Partial<Part>) {
    setParts(parts.map((p, i) => i === index ? { ...p, ...patch } : p))
  }

  function accept(next: Detail) {
    setBase(next)
    setParts(newParts(next))
    setError("")
  }

  async function discard() {
    return !dirty || confirmChange({
      title: "放弃未保存的修改？", description: "已保存的分类拆分会保留。", confirmLabel: "放弃修改",
    })
  }

  async function reload() {
    if (!(await discard())) return
    setBusy(true)
    try {
      accept(await refresh())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function submit(remove = false) {
    if (busy || stale || pending || (!remove && !items.length)) return
    if (remove && !(await confirmChange({
      title: "取消这笔拆分？",
      description: `原交易和关联退款将按「${tx.category_name || "未分类"}」统计。余额不变。`,
      confirmLabel: "确认取消拆分", destructive: true,
    }))) return
    setBusy(true)
    try {
      const next = await saveSplits(base, remove ? undefined : items)
      accept(next)
      client.setQueryData(detailKey(tx.id), next)
      notify(remove ? "已恢复原分类" : "已保存分类拆分")
      await invalidateDomainQueries("transactions")
    } catch (e) {
      setError(e instanceof TypeError ? "网络中断，请刷新后核对保存结果" : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <BentoCard className="col-span-1" title={editing ? "编辑分类拆分" : "分配金额"} action={
      <Button variant="ghost" size="sm" disabled={busy} onClick={async () => { if (await discard()) choose() }}>
        <ArrowLeftRight size={14} />换一笔交易
      </Button>
    }>
      <div className="grid gap-3 text-[13px]">
        {parts.map((part, i) => (
          <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
            <Select value={part.category} ariaLabel={`分类 ${i + 1}`} placeholder="选择分类"
              className="[&>span:first-child]:truncate" disabled={busy} onValueChange={(category) => update(i, { category })}
              options={categories.filter((c) => String(c.id) === part.category || !picked.has(String(c.id)))
                .map((c) => ({ value: String(c.id), label: c.name }))} />
            <Input aria-label={`金额 ${i + 1}（元）`} value={part.amount} inputMode="decimal" placeholder="0.00 元"
              className="text-right tabular-nums" disabled={busy} onChange={(e) => update(i, { amount: e.target.value })} />
            <Button variant="icon" size="icon-sm" aria-label={`移除第 ${i + 1} 项`} disabled={busy || parts.length <= 2}
              onClick={() => setParts(parts.filter((_, n) => n !== i))}><Trash2 size={15} /></Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-1">
          <Button size="sm" variant="accent" disabled={busy || !canAdd}
            onClick={() => setParts([...parts, { category: "", amount: "" }])}><Plus size={14} />添加分类</Button>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setParts(divide(parts, tx.amount_cents))}>平均分配</Button>
            {remaining !== null && remaining > 0 && empty >= 0 &&
              <Button size="sm" variant="soft" disabled={busy} onClick={() => update(empty, { amount: decimal(remaining) })}>填入余款</Button>}
          </div>
        </div>
        <Allocation parts={parts} categories={categories} total={tx.amount_cents} />
        <div role="status" className="grid gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] px-3 py-2.5 text-[var(--muted)]">
          {remaining !== null && <div className="flex flex-wrap items-center justify-between gap-1">
            <span>已分配 <MoneyText value={tx.amount_cents - remaining} /></span>
            {remaining === 0 ? <span className="flex items-center gap-1 text-sm font-semibold text-[var(--accent-ink)]"><Check size={15} />金额已分配完</span>
              : <span className={`text-base font-semibold tabular-nums ${remaining < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>{remaining < 0 ? "已超出 " : "还剩 "}
                <MoneyText value={Math.abs(remaining)} /></span>}
          </div>}
          {categories.length < 2 ? "同一收支类型至少需要两个分类，请先添加分类。" :
            missing ? "部分分类已失效，请重新选择。" : issue || (remaining === 0 && empty >= 0 && "每项金额都要大于零")}
        </div>
        {(error || stale || pending || queue.offline) && (
          <div role="alert" className="grid justify-items-start gap-1 text-[var(--warn)]">
            {pending ? "交易或退款有本机变更，请完成同步后再拆分。" :
              stale ? "交易或退款已变化，当前修改尚未保存。" : error || "请联网后刷新再操作。"}
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void reload()}>刷新交易</Button>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {editing && <Button variant="ghost" disabled={busy || stale || pending || queue.offline}
            onClick={() => void submit(true)}>取消拆分</Button>}
          <Button variant="primary" loading={busy} disabled={!items.length || missing || !dirty || stale || pending || queue.offline}
            onClick={() => void submit()}>{editing ? "保存修改" : "保存拆分"}</Button>
        </div>
      </div>
    </BentoCard>
  )
}
