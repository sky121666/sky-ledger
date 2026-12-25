import { useEffect, useState } from "react"
import { BentoCard, CleanRow, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { client, notify, types, useApiQuery } from "@/core"
import { api } from "@/platform/bridge"
import type { DuplicateIgnoreRule, ListResponse } from "@/types/api"

const path = "transactions/duplicate-ignore-rules"

export function DuplicateIgnoreRulesCard() {
  const { data, isPending, isError } = useApiQuery<ListResponse<DuplicateIgnoreRule>>(path)
  const [busyId, setBusyId] = useState<number | null>(null)

  const [hadItems, setHadItems] = useState(Boolean(data?.items.length))
  useEffect(() => {
    if (data?.items.length) setHadItems(true)
  }, [data?.items.length])

  if (!isError && !hadItems && !data?.items.length) return null

  async function restore(id: number) {
    setBusyId(id)
    try {
      await api(`${path}/${id}`, "DELETE")
      notify("已恢复重复提醒")
      await client.invalidateQueries({ queryKey: [path] })
    } catch (err) {
      notify(err instanceof Error ? err.message : "恢复提醒失败")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <BentoCard title="已忽略的重复提醒">
      {!data?.items.length && (
        <p className="m-0 py-4 text-center text-[13px] text-[var(--muted)]">
          {isPending ? "正在加载规则…" : isError ? "规则加载失败" : "暂无忽略的重复提醒规则"}
        </p>
      )}
      {data?.items.map((rule) => (
        <CleanRow
          key={rule.id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{types[rule.type]}</Badge>
              <MoneyText value={rule.amount_cents} />
            </span>
          }
          sub={<span className="whitespace-normal break-all">
            {rule.remark ? "备注匹配：" + rule.remark : "同账户无备注：" + (rule.account_name || "账户 #" + rule.account_id)}
          </span>}
        >
          <Button size="sm" variant="soft" disabled={busyId !== null} loading={busyId === rule.id} onClick={() => void restore(rule.id)}>
            恢复提醒
          </Button>
        </CleanRow>
      ))}
    </BentoCard>
  )
}
