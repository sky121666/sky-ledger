import { useState } from "react"
import { Eye, EyeOff, Plus } from "lucide-react"
import { Link } from "react-router-dom"
import { BentoCard, BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, HelpTip, useConfirm } from "@/components/ui"
import { formatMoney, invalidateDomainQueries, notify, useApiQuery, useApp } from "@/core"
import type { Account, Category, InventoryResponse } from "@/types/api"
import { saveReceipt, type Purchase } from "./api"
import { blankDraft, fromScan, line, review, type Draft } from "./draft"
import { Checkout } from "./Checkout"
import { LineEditor } from "./LineEditor"
import { ReceiptScan } from "./ReceiptScan"
import { ShoppingHistory } from "./ShoppingHistory"

export function ShoppingPage() {
  const confirm = useConfirm()
  const { prefs } = useApp()
  const aiEnabled = prefs.ai_enabled !== false
  const [visible, setVisible] = useState(false)
  const hidden = prefs.hide_amounts && !visible
  const [draft, setDraft] = useState(blankDraft)
  const [selected, choose] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reset, setReset] = useState(0)
  const [error, setError] = useState("")
  const [saved, setSaved] = useState<Purchase>()
  const acc = useApiQuery<{ items: Account[] }>("accounts")
  const cats = useApiQuery<{ items: Category[] }>("categories?type=expense")
  const stock = useApiQuery<InventoryResponse>("inventory?tab=all&q=")
  const accounts = (acc.data?.items ?? []).filter((a) => !a.is_archived)
  const account = accounts.find((a) => a.id === (selected || (accounts.length === 1 && accounts[0].id)))
  const categories = cats.data?.items ?? []
  const totals = review(draft, account?.id ?? 0, categories)
  const busy = scanning || saving
  const loading = acc.isLoading || cats.isLoading
  const failed = acc.error || cats.error
  const isDirtyDraft = Boolean(
    draft.image || draft.merchant.trim() || draft.discount.trim() || draft.paid.trim() ||
    draft.lines.length > 1 || draft.lines[0]?.name.trim() || draft.lines[0]?.amount.trim() || draft.lines[0]?.stock,
  )

  function patch(change: Partial<Draft>) {
    setError("")
    setSaved(undefined)
    setDraft((d) => ({ ...d, ...change }))
  }
  function clear() {
    setDraft(blankDraft())
    setError("")
    setReset((x) => x + 1)
  }

  async function submit() {
    const { receipt, allocations, stocked } = totals
    if (!receipt || !account || busy) return
    if (!await confirm({
      title: "确认记入这笔支出？",
      description: `${receipt.occurred_on} · ${account.name} 支出 ${formatMoney(receipt.amount_cents)}，共 ${allocations.length} 个分类。` +
        (stocked ? `另将 ${stocked} 项商品加入库存。` : "本次不入库。"),
      confirmLabel: "确认记账",
    })) return
    setSaving(true)
    setError("")
    try {
      const result = await saveReceipt(receipt, draft.key)
      clear()
      setSaved(result)
      await invalidateDomainQueries()
    } catch (e) {
      setError((e instanceof Error ? e.message : "保存失败") + "。已保留小票，可使用原内容重试。")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageTopBar title="小票商品识别">
        {prefs.hide_amounts && (
          <Button variant="soft" onClick={() => setVisible(!visible)}>
            {hidden ? <Eye size={16} /> : <EyeOff size={16} />}{hidden ? "查看金额" : "隐藏金额"}
          </Button>
        )}
        {!hidden && isDirtyDraft && <Button variant="ghost" disabled={busy} onClick={async () => {
          if (await confirm({ title: "清空这张小票？", description: "会移除图片和未保存的商品。", confirmLabel: "清空", destructive: true })) {
            clear()
            setSaved(undefined)
          }
        }}>清空草稿</Button>}
      </PageTopBar>
      {hidden ? <p className="text-sm text-[var(--muted)]">请先查看金额，再核对商品和实付。</p> :
        loading ? <BentoSkeleton compact /> :
        failed ? <Button onClick={() => { void acc.refetch(); void cats.refetch() }}>加载失败，重新获取账户和分类</Button> : (
        <>
          {saved && <p role="status" className="mb-3 rounded-[var(--radius-slot)] bg-[var(--accent-soft)] p-3 text-sm text-[var(--accent-ink)]">
            {saved.replayed ? "这张小票已保存，未重复记账或入库。" : `已记 1 笔支出，入库 ${saved.stock_count} 项。`}
            <Link to={`/tools/history?tx=${saved.transaction_id}`} className="ml-1 underline">查看交易</Link>
          </p>}
          <div inert={busy} aria-busy={busy}>
            <BentoGrid>
              <BentoCard span={8} title={
                <span className="inline-flex items-center gap-1.5">
                  <span>商品明细</span>
                  <HelpTip label="明细金额填写说明">
                    填写每行全部商品已扣单品优惠后的金额；整单满减或抹零在付款区填写。
                  </HelpTip>
                </span>
              } action={<span className="text-xs tabular-nums text-[var(--muted)]">{draft.lines.length} 项</span>}>
                {aiEnabled && (
                  <ReceiptScan key={reset} busy={busy} setBusy={setScanning}
                    apply={(scan) => patch(fromScan(scan, categories))} />
                )}
                {draft.image && (
                  <p className="mt-3 text-[12px] text-[var(--muted)]">请逐行核对识别结果后再保存。</p>
                )}
                {stock.error && (
                  <div role="alert" className="my-3 flex items-center justify-between gap-2 rounded-[var(--radius-slot)] bg-[var(--warn-soft)] px-3 py-2 text-[12.5px] text-[var(--warn)]">
                    <span>库存暂未连通，仍可仅记账。</span>
                    <Button size="sm" variant="soft" onClick={() => void stock.refetch()}>重试</Button>
                  </div>
                )}
                <div className="mt-3 divide-y divide-[var(--edge)]/70">
                  {draft.lines.map((l, i) => <LineEditor key={l.key} index={i} total={draft.lines.length} value={l}
                    categories={categories} inventory={stock.data?.items ?? []}
                    change={(v) => patch({ lines: draft.lines.map((row) => row === l ? { ...row, ...v } : row) })}
                    remove={draft.lines.length > 1 ? () => {
                      const nextLines = draft.lines.filter((row) => row !== l)
                      patch({ lines: nextLines })
                      const label = l.name.trim() ? `已移除「${l.name.trim()}」` : "已移除商品行"
                      notify(label, {
                        duration: 5000,
                        action: {
                          label: "撤销",
                          onClick: () => setDraft((prev) => prev.lines.some((x) => x.key === l.key)
                            ? prev
                            : { ...prev, lines: [...prev.lines.slice(0, i), l, ...prev.lines.slice(i)] }),
                        },
                      })
                    } : undefined} />)}
                </div>
                <Button className="mt-3" variant="soft" disabled={draft.lines.length >= 100}
                  onClick={() => patch({ lines: [...draft.lines, line(draft.lines.at(-1)?.category)] })}>
                  <Plus size={16} />添加商品
                </Button>
              </BentoCard>
              <Checkout accounts={accounts} account={account?.id ?? 0} choose={choose} categories={categories}
                draft={draft} patch={patch} totals={totals} save={submit} saving={saving}
                disabled={busy || (totals.stocked > 0 && !stock.data)} error={error} />
            </BentoGrid>
          </div>
          <ShoppingHistory key={reset} />
        </>
      )}
    </>
  )
}
