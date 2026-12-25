import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { RefreshCw, Settings2, Sparkles } from "lucide-react"
import { Badge, Button, EmptyState, ResponsiveModal, Switch } from "@/components/ui"
import { client, invalidateDomainQueries, notify, useApp } from "@/core"
import type { Category } from "@/types/api"
import { analyzeRules, applyAIRules, type AnalyzeRulesResult, type RuleProposal } from "./api"
import { AiRuleProposalRow, NEW_CATEGORY_OPTION } from "./AiRuleProposalRow"

function proposalKey(p: RuleProposal) {
  return `${p.type}|${p.field}|${p.mode}|${p.pattern.toLowerCase()}`
}

function defaultCategoryValue(p: RuleProposal) {
  return p.new_category ? NEW_CATEGORY_OPTION : String(p.category_id)
}

export function AiRuleAnalyzerModal({
  categories = [],
  close,
  onApplied,
}: {
  categories?: Category[]
  close: () => void
  onApplied: () => void
}) {
  const { prefs } = useApp()
  const [allowCreateCat, setAllowCreateCat] = useState(Boolean(prefs.ai_auto_create_category))
  const [createRules, setCreateRules] = useState(Boolean(prefs.ai_auto_create_rules))
  const [applyUncat, setApplyUncat] = useState(true)
  const [loading, setLoading] = useState(true)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<AnalyzeRulesResult | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [patternEdits, setPatternEdits] = useState<Record<string, string>>({})
  const [categoryEdits, setCategoryEdits] = useState<Record<string, string>>({})

  const aiEnabled = prefs.ai_enabled !== false
  const runAnalysis = useCallback(async (allowCreate: boolean) => {
    setLoading(true)
    setError("")
    try {
      const data = await analyzeRules({ use_ai: aiEnabled, allow_create_category: allowCreate })
      setResult(data)
      setSelected(data.proposals.map(proposalKey))
      setPatternEdits({})
      setCategoryEdits({})
      if (data.uncategorized_count === 0 && data.proposals.length > 0) setCreateRules(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "分析失败，请重试")
      setResult(null)
      setSelected([])
    } finally {
      setLoading(false)
    }
  }, [aiEnabled])

  useEffect(() => {
    void runAnalysis(Boolean(prefs.ai_auto_create_category))
  }, [runAnalysis, prefs.ai_auto_create_category])

  const proposals = result?.proposals ?? []
  const resolved = proposals.map((p) => {
    const key = proposalKey(p)
    const rawPattern = patternEdits[key] ?? p.pattern
    const effectivePattern = rawPattern.trim()
    const categoryValue = categoryEdits[key] ?? defaultCategoryValue(p)
    const parsedCatId = categoryValue !== NEW_CATEGORY_OPTION && /^[1-9]\d*$/.test(categoryValue) ? Number(categoryValue) : 0
    const usesNewCategory = parsedCatId <= 0 && !!p.new_category
    const effectiveCategoryId = parsedCatId > 0 ? parsedCatId : p.category_id
    return { p, key, rawPattern, effectivePattern, categoryValue, usesNewCategory, effectiveCategoryId }
  })
  const chosen = resolved.filter((item) => selected.includes(item.key))
  const hasInvalidPattern = chosen.some((item) => item.effectivePattern.length < 2 || item.effectivePattern.length > 120)
  const newCatCount = new Set(chosen.filter((item) => item.usesNewCategory).map((item) => `${item.p.type}:${item.p.new_category!.name}`)).size
  const uncatImpact = chosen.reduce((sum, item) => sum + item.p.matched_uncategorized_count, 0)

  async function apply() {
    if (applying || !chosen.length || hasInvalidPattern) return
    setApplying(true)
    setError("")
    try {
      const res = await applyAIRules({
        create_categories: allowCreateCat && chosen.some((item) => item.usesNewCategory),
        create_rules: createRules,
        apply_to_uncategorized: applyUncat,
        items: chosen.map((item) => ({
          pattern: item.effectivePattern,
          field: item.p.field,
          mode: item.p.mode,
          type: item.p.type,
          category_id: item.usesNewCategory ? undefined : item.effectiveCategoryId > 0 ? item.effectiveCategoryId : undefined,
          new_category: item.usesNewCategory && item.p.new_category
            ? { name: item.p.new_category.name, icon: item.p.new_category.icon }
            : undefined,
          priority: 100,
        })),
      })
      const parts = [
        res.created_categories ? `新建 ${res.created_categories} 个分类` : "",
        res.created_rules ? `新增 ${res.created_rules} 条规则` : "",
        res.classified_transactions ? `归类 ${res.classified_transactions} 笔交易` : "",
      ].filter(Boolean)
      notify(parts.length ? `已完成：${parts.join(" · ")}` : "所选规则已存在，无需重复添加")
      await Promise.all([
        client.invalidateQueries({ predicate: (q) => { const k = String(q.queryKey[0]); return k === "rules" || k.startsWith("rules/preview") || k.startsWith("categories") } }),
        invalidateDomainQueries("transactions"),
      ])
      onApplied()
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : "应用失败，请重试")
    } finally {
      setApplying(false)
    }
  }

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
                onPatternChange={(value) => setPatternEdits((prev) => ({ ...prev, [key]: value }))}
                onCategoryChange={(value) => setCategoryEdits((prev) => ({ ...prev, [key]: value }))}
              />
            ))}
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
