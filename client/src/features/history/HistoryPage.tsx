import { useState } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import { History, RotateCcw, Trash2 } from "lucide-react"
import { BentoCard, BentoSkeleton, PageTopBar, Pager } from "@/components/bento"
import { Button, EmptyState, SegmentedControl } from "@/components/ui"
import { canApply, pageSize, useHistoryRead, type HistoryData, type HistoryEvent, type Selection } from "./api"
import { Entry, Fields, localTime } from "./HistoryFields"
import { HistoryPicker } from "./HistoryPicker"
import { HistoryReview } from "./HistoryReview"

const events = {
  create: "创建交易", update: "修改交易", delete: "删除交易", rollback: "回滚交易",
  restore: "恢复交易", merge: "合并重复交易", undo: "撤销入账",
}

function VersionRow({ event, current, select, disabled }: {
  event: HistoryEvent
  current: HistoryData["current"]
  select: (s: Selection) => void
  disabled: boolean
}) {
  const { before, after } = event
  const snapshot = before || after
  const choice = { event, current }
  return <article className="grid min-w-0 gap-2.5 py-4 first:pt-1 last:pb-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-sm font-medium">{events[event.action]}</strong>
      <time dateTime={event.recorded_at} className="text-xs text-[var(--muted)]">{localTime(event.recorded_at)}</time>
    </div>
    {before && after ? <Fields before={before} after={after} changes={event.changes} />
      : snapshot && <>
        <Entry tx={snapshot} />
        <details className="text-[13px]">
          <summary className="cursor-pointer text-[var(--muted)]">查看交易详情</summary>
          <div className="mt-2"><Fields before={null} after={snapshot} /></div>
        </details>
      </>}
    {!current && <>
      <span className="text-xs text-[var(--muted)]">保留至 {localTime(event.expires_at)}</span>
      {!event.can_restore && <span className="text-[13px]">这笔交易已{event.action === "merge" ? "合并" : "撤销"}，不能单独恢复。</span>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={disabled || !canApply({ ...choice, action: "purge" })}
          onClick={() => select({ ...choice, action: "purge" })}><Trash2 size={14} />永久清除</Button>
        {event.can_restore && <Button size="sm" variant="accent" disabled={disabled || !canApply({ ...choice, action: "restore" })}
          onClick={() => select({ ...choice, action: "restore" })}><RotateCcw size={14} />预览恢复</Button>}
      </div>
    </>}
    {current && event.can_rollback && before && <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-[var(--muted)]">变更前版本 · {localTime(before.updated_at)}</span>
      <Button size="sm" variant="accent" disabled={disabled || !canApply({ ...choice, action: "rollback" })}
        onClick={() => select({ ...choice, action: "rollback" })}><History size={14} />预览回滚</Button>
    </div>}
  </article>
}

function Versions({ id, back }: { id: number; back: () => void }) {
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Selection>()
  const [error, setError] = useState("")
  const path = id ? `transactions/${id}/history` : "transactions/trash"
  const query = useHistoryRead<HistoryData>(`${path}?page=${page}&page_size=${pageSize}`)
  const data = query.data
  function refresh(message?: string) {
    setSelected(undefined)
    setError(message || "")
    if (message) void query.refetch()
    else setPage(1)
  }
  return <BentoCard title={id ? `交易 #${id}` : "回收站"} action={
    id ? <Button variant="ghost" size="sm" onClick={back}>更换交易</Button> : undefined
  }>
    {!id && <p className="mb-3 text-[13px] text-[var(--muted)]">已删除的交易保留 30 天。恢复关联退款前，请先恢复原支出。</p>}
    {error && <div className="mb-3 text-sm text-[var(--danger)]" role="alert">{error}</div>}
    {query.isLoading && <BentoSkeleton compact />}
    {query.error ? <div role="alert">{query.error.message} <Button size="sm" onClick={() => void query.refetch()}>重试</Button></div>
      : data && <>
        {data.current && <div className="mb-4 grid gap-1 rounded-xl bg-[var(--slot)] p-3">
          <strong className="text-xs text-[var(--muted)]">当前版本</strong>
          <Entry tx={data.current} />
        </div>}
        {!data.items.length && <EmptyState kind="no-results" title={id ? "暂无历史版本" : "回收站为空"}
          description={id ? "交易下次修改时会记录修改前后的内容。" : "保留期限内的已删除交易会显示在这里。"}
          action={page > 1 && <Button onClick={() => setPage(1)}>返回第一页</Button>} />}
        <div className="grid min-w-0 divide-y divide-[var(--edge)]">
          {data.items.map(event => <VersionRow key={event.id} event={event} current={data.current}
            disabled={query.fetchStatus !== "idle"} select={choice => { setSelected(choice); setError("") }} />)}
        </div>
        <Pager page={page} size={pageSize} total={data.total} onChange={setPage} />
      </>}
    {selected && <HistoryReview selection={selected} close={() => setSelected(undefined)} refresh={refresh} />}
  </BentoCard>
}

const HISTORY_TABS = { trash: "回收站", history: "修改历史" } as const
type HistoryTab = keyof typeof HISTORY_TABS

export function HistoryPage() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const raw = params.get("tx")
  const tx = raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0
  const explicitTab = params.get("tab")
  const tab: HistoryTab = explicitTab === "history" || (!explicitTab && tx > 0) ? "history" : "trash"
  function setTab(nextTab: HistoryTab) {
    const next = new URLSearchParams(params)
    if (nextTab === "trash") {
      next.set("tab", "trash")
      next.delete("tx")
    } else {
      next.set("tab", "history")
    }
    setParams(next, { replace: true, state })
  }
  return <>
    <PageTopBar title="历史与回收" />
    <div className="mb-4">
      <SegmentedControl value={tab} onChange={setTab} items={HISTORY_TABS} />
    </div>
    {tab === "trash" ? <Versions id={0} back={() => {}} />
      : tx ? <Versions key={tx} id={tx} back={() => setParams({ tab: "history" }, { replace: true, state })} />
      : <HistoryPicker choose={id => setParams({ tx: String(id) }, { state })} />}
  </>
}
