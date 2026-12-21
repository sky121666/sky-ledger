import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, BellOff, Check, GitMerge } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import { invalidateDomainQueries, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import type { DuplicateSuspectItem, ListResponse } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"

const messages = {
  merge: "已合并去重并回滚余额",
  keep: "已保留两笔记录",
  ignore_rule: "已保留并忽略此类重复提醒",
}

export function DuplicateSuspectBanner() {
  const [pending, setPending] = useState<{ id: number; action: keyof typeof messages }>()
  const [keepingAll, setKeepingAll] = useState(false)
  const busy = keepingAll || !!pending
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
  const items = data?.items ?? []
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

  const resolve = async (id: number, action: keyof typeof messages) => {
    setPending({ id, action })
    try {
      await api(`transactions/${id}/resolve-duplicate`, "POST", { action })
      notify(messages[action])
      await invalidateDomainQueries("transactions")
    } catch (err) {
      notify(err instanceof Error ? err.message : "处理失败")
    } finally {
      setPending(undefined)
    }
  }

  return (
    <BentoCard
      className="mb-4 border-[var(--warn)]/35 bg-[var(--warn-soft)]/30"
      action={items.length > 1 && (
        <Button variant="soft" size="sm" disabled={busy} loading={keepingAll} onClick={keepAll}>
          全部保留
        </Button>
      )}
      title={
        <span className="inline-flex items-center gap-1.5 text-[14px]">
          <AlertTriangle size={15} className="text-[var(--warn)]" />
          <span>发现 {items.length} 笔疑似重复记账</span>
        </span>
      }
    >
      <p className="mt-0 mb-2.5 text-[12px] text-[var(--muted)]">来自多端同步的相似记录，请确认是否合并</p>
      <div className="flex flex-col gap-2">
        {items.map(({ transaction: dup, original: orig, reason }) => (
          <div
            key={dup.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2.5"
          >
            <div className="min-w-0 flex-[1_1_14rem]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">
                  {dup.remark || dup.category_name || dup.account_name}
                </span>
                <MoneyText value={dup.amount_cents} className="text-[13.5px] font-semibold" />
                <Badge tone="warn">{reason}</Badge>
              </div>
              <p className="mt-1 mb-0 truncate text-[12px] text-[var(--muted)] tabular-nums">
                新：{dup.occurred_on} · {dup.account_name} ｜ 原：{orig.occurred_on} · {orig.account_name}
                {orig.remark ? ` · ${orig.remark}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="soft"
                size="sm"
                disabled={busy}
                loading={pending?.id === dup.id && pending.action === "merge"}
                onClick={() => void resolve(dup.id, "merge")}
              >
                <GitMerge size={14} />
                <span>合并去重</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                loading={pending?.id === dup.id && pending.action === "keep"}
                onClick={() => void resolve(dup.id, "keep")}
              >
                <Check size={14} />
                <span>保留两笔</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                loading={pending?.id === dup.id && pending.action === "ignore_rule"}
                onClick={() => void resolve(dup.id, "ignore_rule")}
              >
                <BellOff size={14} />
                <span>不再提醒同类</span>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </BentoCard>
  )
}
