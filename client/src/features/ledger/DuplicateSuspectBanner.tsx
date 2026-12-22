import { useLayoutEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, BellOff, Check, GitMerge } from "lucide-react"
import { Badge, Button, useConfirm } from "@/components/ui"
import { formatMoney, invalidateDomainQueries, notify, txTypeLabels, useApp } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { writeLedger } from "@/platform/syncGate"
import { getSyncStatus } from "@/platform/syncQueue"
import type { DuplicateSuspectItem, ListResponse, Transaction } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"
import { pendingChange } from "./batchTransactions"

const messages = {
  merge: "已合并去重并回滚余额",
  keep: "已保留两笔记录",
  ignore_rule: "已保留并忽略此类重复提醒",
}

export function useDuplicateSuspects() {
  const { data } = useQuery<ListResponse<DuplicateSuspectItem>>({
    queryKey: ["transactions/duplicates"],
    staleTime: 15_000,
    queryFn: async () => {
      if (isOffline()) return { items: [] }
      try {
        return (await api("transactions/duplicates")) as ListResponse<DuplicateSuspectItem>
      } catch (e) {
        if (isOffline() || (e instanceof Error && e.message.includes("离线"))) return { items: [] }
        throw e
      }
    },
  })
  return data?.items ?? []
}

export function DuplicateSuspectBanner() {
  const items = useDuplicateSuspects()
  return <DuplicateSuspectList items={items} standalone />
}

function mergeBlocker(dup: Transaction, orig: Transaction) {
  if (!dup.updated_at?.trim() || !orig.updated_at?.trim()) return "缺少交易版本，无法合并，请刷新后核对"
  const { items, offline, storageError } = getSyncStatus()
  if (offline || storageError) return "无法核对同步状态，请恢复同步后再合并"
  if ([dup, orig].some((tx) => tx._pending || pendingChange(items, tx.id) ||
    (tx.client_key && items.some((op) => op.client_key === tx.client_key)))) {
    return "交易或关联退款有待同步变更，暂时无法合并，请先完成同步"
  }
}

function PairRow({ label, item }: { label: string; item: Transaction }) {
  const account = item.to_account_name ? `${item.account_name} → ${item.to_account_name}` : item.account_name
  const details = [item.occurred_on, account, item.remark || item.category_name].filter(Boolean).join(" · ")
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] tabular-nums">
      <span className="font-medium">{label} · {txTypeLabels[item.type]}</span>
      <MoneyText value={item.amount_cents} className="text-[13.5px]" />
      <span className="text-[12px] wrap-anywhere text-[var(--muted)]">{details}</span>
    </div>
  )
}

export function DuplicateSuspectList({ items, standalone = false }: { items: DuplicateSuspectItem[]; standalone?: boolean }) {
  const ask = useConfirm()
  const hidden = useApp().prefs.hide_amounts
  const latest = useRef(items)
  useLayoutEffect(() => {
    latest.current = items
    return () => { latest.current = [] }
  }, [items])
  const [pending, setPending] = useState<{ id: number; action: keyof typeof messages }>()
  const [keepingAll, setKeepingAll] = useState(false)
  const busy = keepingAll || !!pending
  if (!items.length) return null

  const keepAll = async () => {
    setKeepingAll(true)
    let failed = 0
    try {
      for (const { transaction } of items) {
        try {
          await api(`transactions/${transaction.id}/resolve-duplicate`, "POST", { action: "keep" })
        } catch {
          failed++
        }
      }
      await invalidateDomainQueries("transactions")
      notify(failed ? `已保留 ${items.length - failed} 笔，${failed} 笔处理失败` : `已全部保留 ${items.length} 笔记录`)
    } finally {
      setKeepingAll(false)
    }
  }

  const resolve = async ({ transaction: dup, original: orig }: DuplicateSuspectItem, action: keyof typeof messages) => {
    if (busy) return
    setPending({ id: dup.id, action })
    try {
      const path = `transactions/${dup.id}/resolve-duplicate`
      if (action === "merge") {
        const blocker = mergeBlocker(dup, orig)
        if (blocker) return notify(blocker)
        // 冻结用户核对的两个版本。确认期间的刷新不能悄悄替换提交值。
        const body = { action, base_updated_at: dup.updated_at, original_updated_at: orig.updated_at }
        const amount = (tx: Transaction) => hidden ? "****" : formatMoney(tx.amount_cents)
        const ok = await ask({
          title: "合并这两笔交易？",
          description: `保留原交易（${amount(orig)}），合并备注和标签。删除新交易（${amount(dup)}），并回滚新交易对账户余额的影响。`,
          confirmLabel: "确认合并", destructive: true,
        })
        if (!ok) return
        const current = latest.current.find((item) => item.transaction.id === dup.id)
        if (!current || current.original.id !== orig.id || current.original.updated_at !== body.original_updated_at ||
          current.transaction.updated_at !== body.base_updated_at) {
          return notify("交易已变化，无法合并，请重新核对两笔记录")
        }
        const changed = mergeBlocker(current.transaction, current.original)
        if (changed) return notify(changed)
        await writeLedger(() => api(path, "POST", body))
      } else {
        await api(path, "POST", { action })
      }
      notify(messages[action])
      await invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败，请重新加载"))
    } catch (err) {
      if (action === "merge") {
        notify(err instanceof TypeError ? "无法确认合并结果，请联网后核对" : `无法合并，${err instanceof Error ? err.message : "请重新核对两笔交易"}`)
        await invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败，请重新加载"))
      } else notify(err instanceof Error ? err.message : "处理失败")
    } finally {
      setPending(undefined)
    }
  }

  const action = items.length > 1 && (
    <Button variant="soft" size="sm" disabled={busy} loading={keepingAll} onClick={keepAll}>
      全部保留
    </Button>
  )
  const content = (
    <>
      {!standalone && action && <div className="mb-2 flex justify-end">{action}</div>}
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <div
            key={item.transaction.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2.5"
          >
            <div className="grid min-w-0 flex-[1_1_14rem] gap-1">
              <Badge tone="warn" className="justify-self-start">{item.reason}</Badge>
              <PairRow label="原交易" item={item.original} />
              <PairRow label="新交易" item={item.transaction} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="soft"
                size="sm"
                disabled={busy}
                loading={pending?.id === item.transaction.id && pending.action === "merge"}
                onClick={() => void resolve(item, "merge")}
              >
                <GitMerge size={14} />
                <span>合并去重</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                loading={pending?.id === item.transaction.id && pending.action === "keep"}
                onClick={() => void resolve(item, "keep")}
              >
                <Check size={14} />
                <span>保留两笔</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                loading={pending?.id === item.transaction.id && pending.action === "ignore_rule"}
                onClick={() => void resolve(item, "ignore_rule")}
              >
                <BellOff size={14} />
                <span>不再提醒同类</span>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </>
  )
  if (!standalone) return content
  return (
    <BentoCard
      className="mb-4 border-[var(--warn)]/35 bg-[var(--warn-soft)]/30"
      action={action}
      title={
        <span className="inline-flex items-center gap-1.5 text-[14px]">
          <AlertTriangle size={15} className="text-[var(--warn)]" />
          <span>发现 {items.length} 笔疑似重复记账</span>
        </span>
      }
    >
      <p className="mt-0 mb-2.5 text-[12px] text-[var(--muted)]">请核对相似记录，确认是否合并</p>
      {content}
    </BentoCard>
  )
}
