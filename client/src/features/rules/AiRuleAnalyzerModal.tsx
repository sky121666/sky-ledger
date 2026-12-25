import { Link } from "react-router-dom"
import { RefreshCw, Settings2, Sparkles } from "lucide-react"
import { Badge, Button, EmptyState, ResponsiveModal, Switch } from "@/components/ui"
import type { Category } from "@/types/api"
import { AiRuleProposalRow } from "./AiRuleProposalRow"
import { useAiRuleAnalyzer } from "./useAiRuleAnalyzer"

export function AiRuleAnalyzerModal({
  categories = [],
  close,
  onApplied,
}: {
  categories?: Category[]
  close: () => void
  onApplied: () => void
}) {
  const {
    allowCreateCat, setAllowCreateCat,
    createRules, setCreateRules,
    applyUncat, setApplyUncat,
    loading, applying, error, result,
    proposals, resolved, chosen, selected, setSelected,
    hasInvalidPattern, newCatCount, uncatImpact,
    runAnalysis, apply, setPatternEdit, setCategoryEdit,
  } = useAiRuleAnalyzer({ close, onApplied })

  return (
    <ResponsiveModal
      title="AI 分析归类"
      onClose={close}
      className="max-w-[600px]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--edge)] pt-3">
          <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--ink-secondary)]">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={createRules} onChange={(e) => setCreateRules(e.target.checked)} />
              保存为规则
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input type="checkbox" className="size-3.5 accent-[var(--accent)]" checked={applyUncat} onChange={(e) => setApplyUncat(e.target.checked)} />
              归类历史未分类
            </label>
          </div>
          <Button variant="primary" loading={applying}
            disabled={loading || applying || !chosen.length || hasInvalidPattern || (!createRules && !applyUncat)}
            onClick={() => void apply()}>
            <Sparkles size={14} />一键应用（{chosen.length}）
          </Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)]/75 px-3 py-2 text-[12.5px]">
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-[var(--ink)]">
            <Switch
              aria-label="允许自动新建分类"
              checked={allowCreateCat}
              disabled={loading || applying}
              onCheckedChange={(next) => { setAllowCreateCat(next); void runAnalysis(next) }}
            />
            允许自动新建分类
          </label>
          <div className="flex items-center gap-2">
            <Link to="/settings?tab=ai" onClick={close} className="inline-flex items-center gap-1 text-[12px] text-[var(--muted)] no-underline hover:text-[var(--ink)]">
              <Settings2 size={13} />AI 设置
            </Link>
            <Button variant="ghost" size="sm" disabled={loading || applying} onClick={() => void runAnalysis(allowCreateCat)} className="h-7 px-2 text-[12px]">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />重新分析
            </Button>
          </div>
        </div>

        {result && !loading && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]">
            <Badge tone={result.source === "ai" ? "accent" : "neutral"}>
              {result.source === "ai" ? "AI 模型分析" : "本地智能归类"}
            </Badge>
            <span>已扫描 {result.analyzed_transactions} 笔流水 · {result.uncategorized_count} 笔未分类</span>
            {chosen.length > 0 && (
              <span className="text-[var(--ink-secondary)]">
                预计：{newCatCount ? `建 ${newCatCount} 分类 · ` : ""}{uncatImpact ? `归类 ${uncatImpact} 笔` : "沉淀规则"}
              </span>
            )}
          </div>
        )}
        {result?.message && !loading && <p className="rounded-[var(--radius-slot)] bg-[var(--warn-soft)] px-3 py-1.5 text-[12px] text-[var(--warn)]">{result.message}</p>}
        {error && <p role="alert" className="text-[13px] text-[var(--danger)]">{error}</p>}

        {loading ? (
          <div role="status" className="py-10 text-center text-[13px] text-[var(--muted)]">正在分析商户与未分类流水…</div>
        ) : proposals.length === 0 ? (
          <EmptyState
            kind="no-results"
            size="card"
            title="暂无可建议的新规则"
            description="现有规则已覆盖常见商户，或暂时没有可识别的未分类交易。"
          />
        ) : (
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between px-1 text-[12px] text-[var(--muted)]">
              <span>建议 {proposals.length} 条规则（勾选或微调后生效）</span>
              <button type="button" className="cursor-pointer border-0 bg-transparent text-[var(--accent-ink)]"
                onClick={() => setSelected(chosen.length === proposals.length ? [] : resolved.map((item) => item.key))}>
                {chosen.length === proposals.length ? "取消全选" : "全选"}
              </button>
            </div>
            {resolved.map(({ p, key, rawPattern, categoryValue }) => (
              <AiRuleProposalRow
                key={key}
                proposal={p}
                checked={selected.includes(key)}
                pattern={rawPattern}
                categoryValue={categoryValue}
                categories={categories}
                disabled={applying}
                onToggle={(next) => setSelected(next ? [...selected, key] : selected.filter((k) => k !== key))}
                onPatternChange={(value) => setPatternEdit(key, value)}
                onCategoryChange={(value) => setCategoryEdit(key, value)}
              />
            ))}
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
