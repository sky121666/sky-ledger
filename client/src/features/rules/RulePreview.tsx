import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { Badge, Button, Card, CardHeader, CardTitle, EmptyState, useConfirm } from "@/components/ui"
import { formatMoney, invalidateDomainQueries, notify, txTypeLabels, useApp } from "@/core"
import { applyRules, previewRules } from "./api"

export function RulePreview({ tx, clearFilter }: { tx: number; clearFilter: () => void }) {
  const { prefs } = useApp()
  const ask = useConfirm()
  const [pages, setPages] = useState([0])
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const before = pages[pages.length - 1]
  const preview = useQuery({
    queryKey: ["rules/preview", tx, before],
    queryFn: () => previewRules(tx, before),
    staleTime: 0, gcTime: 0,
  })
  const rows = preview.data?.items ?? []
  const next = preview.data?.next_before_id
  const chosen = rows.filter((item) => selected.includes(item.preview_token))
  const blocked = busy || preview.fetchStatus !== "idle" || !!preview.error

  function changePage(stack: number[]) {
    setSelected([])
    setError("")
    setPages(stack)
  }

  async function apply() {
    if (blocked || !chosen.length || !await ask({
      title: `为 ${chosen.length} 笔交易补上分类？`,
      description: "将按预览结果修改所选交易的分类。若规则或任一笔交易有变化，整批取消。",
      confirmLabel: "确认应用",
    })) return
    setBusy(true)
    setError("")
    try {
      const result = await applyRules(chosen)
      notify(`已分类 ${result.updated} 笔交易`)
      changePage([0])
      await invalidateDomainQueries("rules/apply")
    } catch (e) {
      setError(e instanceof Error ? e.message : "应用失败，请刷新后重试")
      setSelected([])
      void preview.refetch()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tx ? `交易 #${tx} 的匹配结果` : "历史未分类交易"}</CardTitle>
        <div className="flex items-center gap-1">
          {!!tx && <Button variant="ghost" size="sm" onClick={clearFilter} disabled={busy}>查看全部</Button>}
          <Button variant="icon" size="icon" aria-label="刷新匹配结果" disabled={busy || preview.isFetching}
            onClick={() => { changePage(pages); void preview.refetch() }}><RefreshCw size={16} /></Button>
        </div>
      </CardHeader>
      {error && <p role="alert" className="mb-2 text-sm text-[var(--danger)]">{error}</p>}
      {preview.error ? <p role="alert" className="text-sm text-[var(--danger)]">{preview.error.message}</p>
        : preview.isPending ? <p role="status" className="text-sm text-[var(--muted)]">正在查找匹配的交易…</p>
        : rows.length === 0 ? <EmptyState size="card" kind="no-results" title="暂无匹配的未分类交易" />
        : <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <Button variant="soft" size="sm" disabled={blocked}
              onClick={() => setSelected(chosen.length === rows.length ? [] : rows.map((row) => row.preview_token))}>
              {chosen.length === rows.length ? "取消全选" : `本页全选 · ${rows.length}`}
            </Button>
            <Button variant="primary" loading={busy} disabled={blocked || !chosen.length} onClick={apply}>
              应用所选（{chosen.length}）
            </Button>
          </div>
          <div className="max-h-[60vh] divide-y divide-[var(--edge)] overflow-y-auto">
            {rows.map((row) => (
              <label key={row.id} className="flex min-w-0 cursor-pointer items-center gap-3 py-3 text-sm">
                <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent)]" disabled={blocked}
                  aria-label={`选择交易 #${row.id}`} checked={selected.includes(row.preview_token)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, row.preview_token] : selected.filter((s) => s !== row.preview_token))} />
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="wrap-anywhere">{row.remark}</span>
                  <span className="text-xs text-[var(--muted)] wrap-anywhere">{row.occurred_on} · {row.account_name} · {txTypeLabels[row.type]}</span>
                  <span className="text-xs text-[var(--muted)] wrap-anywhere">命中「{row.pattern}」</span>
                </span>
                <span className="flex max-w-[42%] min-w-0 flex-col items-end gap-1">
                  {!prefs.hide_amounts && <span className="tabular-nums wrap-anywhere">{formatMoney(row.amount_cents)}</span>}
                  <Badge tone="accent" className="max-w-full whitespace-normal wrap-anywhere">{row.category_name}</Badge>
                </span>
              </label>
            ))}
          </div>
        </>}
      {(pages.length > 1 || !!next) && (
        <div className="mt-3 flex justify-between gap-2">
          <Button variant="soft" disabled={busy || pages.length === 1} onClick={() => changePage(pages.slice(0, -1))}>上一页</Button>
          <Button variant="soft" disabled={blocked || !next} onClick={() => next && changePage([...pages, next])}>下一页</Button>
        </div>
      )}
    </Card>
  )
}
