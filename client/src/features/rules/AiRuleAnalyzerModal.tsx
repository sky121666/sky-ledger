import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowRight, RefreshCw, Settings2, Sparkles } from "lucide-react"
import { EntityIcon } from "@/components/bento"
import { Badge, Button, EmptyState, ResponsiveModal, Switch } from "@/components/ui"
import { client, invalidateDomainQueries, notify, txTypeLabels, useApp } from "@/core"
import { analyzeRules, applyAIRules, fieldLabels, modeLabels, type AnalyzeRulesResult, type RuleProposal } from "./api"

function proposalKey(p: RuleProposal) {
  return `${p.type}|${p.field}|${p.mode}|${p.pattern.toLowerCase()}`
}

export function AiRuleAnalyzerModal({ close, onApplied }: { close: () => void; onApplied: () => void }) {
  const { prefs } = useApp()
  const [allowCreateCat, setAllowCreateCat] = useState(Boolean(prefs.ai_auto_create_category))
  const [createRules, setCreateRules] = useState(Boolean(prefs.ai_auto_create_rules))
  const [applyUncat, setApplyUncat] = useState(true)
  const [loading, setLoading] = useState(true)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<AnalyzeRulesResult | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const runAnalysis = useCallback(async (allowCreate: boolean) => {
    setLoading(true)
    setError("")
    try {
      const data = await analyzeRules({ use_ai: Boolean(prefs.ai_auto_classify), allow_create_category: allowCreate })
      setResult(data)
      setSelected(data.proposals.map(proposalKey))
      if (data.uncategorized_count === 0 && data.proposals.length > 0) setCreateRules(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "分析失败，请重试")
      setResult(null)
      setSelected([])
    } finally {
      setLoading(false)
    }
  }, [prefs.ai_auto_classify])

  useEffect(() => {
    void runAnalysis(Boolean(prefs.ai_auto_create_category))
  }, [runAnalysis, prefs.ai_auto_create_category])

  const proposals = result?.proposals ?? []
  const chosen = proposals.filter((p) => selected.includes(proposalKey(p)))
  const newCatCount = new Set(chosen.filter((p) => p.new_category).map((p) => `${p.type}:${p.new_category!.name}`)).size
  const uncatImpact = chosen.reduce((sum, p) => sum + p.matched_uncategorized_count, 0)

  async function apply() {
    if (applying || !chosen.length) return
    setApplying(true)
    setError("")
    try {
      const res = await applyAIRules({
        create_categories: allowCreateCat && chosen.some((p) => !!p.new_category),
        create_rules: createRules,
        apply_to_uncategorized: applyUncat,
        items: chosen.map((p) => ({
          pattern: p.pattern, field: p.field, mode: p.mode, type: p.type,
          category_id: p.category_id > 0 ? p.category_id : undefined,
          new_category: p.category_id <= 0 && p.new_category ? { name: p.new_category.name, icon: p.new_category.icon } : undefined,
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
        client.invalidateQueries({ queryKey: ["rules"] }),
        client.invalidateQueries({ queryKey: ["categories"] }),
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
      className="max-w-[580px]"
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
          <Button variant="primary" loading={applying} disabled={loading || applying || !chosen.length || (!createRules && !applyUncat)} onClick={() => void apply()}>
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
              <span>建议 {proposals.length} 条规则（勾选后生效）</span>
              <button type="button" className="cursor-pointer border-0 bg-transparent text-[var(--accent-ink)]"
                onClick={() => setSelected(chosen.length === proposals.length ? [] : proposals.map(proposalKey))}>
                {chosen.length === proposals.length ? "取消全选" : "全选"}
              </button>
            </div>
            {proposals.map((p) => {
              const key = proposalKey(p)
              const checked = selected.includes(key)
              return (
                <label key={key} className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-slot)] border border-[var(--edge)]/80 bg-[var(--card)] px-3 py-2.5 text-[13px] transition-colors hover:bg-[var(--slot)]/50">
                  <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--accent)]" aria-label={`选择建议 ${p.pattern}`}
                    checked={checked} onChange={(e) => setSelected(e.target.checked ? [...selected, key] : selected.filter((k) => k !== key))} />
                  <div className="grid min-w-0 flex-1 gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="font-semibold text-[var(--ink)]">{p.pattern}</strong>
                      <ArrowRight size={13} className="shrink-0 text-[var(--muted)]" />
                      {p.new_category ? (
                        <Badge tone="accent" className="inline-flex items-center gap-1">
                          <EntityIcon name={p.new_category.icon} size="sm" className="size-4 rounded-[4px]" />
                          + 新建「{p.new_category.name}」
                        </Badge>
                      ) : (
                        <Badge tone="neutral">{p.category_name}</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
                      <span>{txTypeLabels[p.type]} · {fieldLabels[p.field]}{modeLabels[p.mode]}</span>
                      <span>{p.matched_uncategorized_count > 0 ? `可归类 ${p.matched_uncategorized_count} 笔` : `历史命中 ${p.matched_total_count} 笔`}</span>
                      {p.reason && <span>· {p.reason}</span>}
                    </div>
                  </div>
                </label>
              )
            })}
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
