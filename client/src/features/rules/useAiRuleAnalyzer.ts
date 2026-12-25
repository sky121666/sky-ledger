import { useCallback, useEffect, useState } from "react"
import { client, invalidateDomainQueries, notify, useApp } from "@/core"
import { analyzeRules, applyAIRules, type AnalyzeRulesResult, type RuleProposal } from "./api"
import { NEW_CATEGORY_OPTION } from "./AiRuleProposalRow"

function proposalKey(p: RuleProposal) {
  return `${p.type}|${p.field}|${p.mode}|${p.pattern.toLowerCase()}`
}

function defaultCategoryValue(p: RuleProposal) {
  return p.new_category ? NEW_CATEGORY_OPTION : String(p.category_id)
}

export function useAiRuleAnalyzer({ close, onApplied }: { close: () => void; onApplied: () => void }) {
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

  return {
    allowCreateCat, setAllowCreateCat,
    createRules, setCreateRules,
    applyUncat, setApplyUncat,
    loading, applying, error, result,
    proposals, resolved, chosen, selected, setSelected,
    hasInvalidPattern, newCatCount, uncatImpact,
    runAnalysis, apply,
    setPatternEdit: (key: string, value: string) => setPatternEdits((prev) => ({ ...prev, [key]: value })),
    setCategoryEdit: (key: string, value: string) => setCategoryEdits((prev) => ({ ...prev, [key]: value })),
  }
}
