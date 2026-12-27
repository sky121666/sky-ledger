import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react"
import { BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, Card, CardHeader, CardTitle, EmptyState, Switch, useConfirm } from "@/components/ui"
import { client, notify, txTypeLabels, useApiQuery, useApp } from "@/core"
import { isBookMember } from "@/platform/bookSession"
import type { Category } from "@/types/api"
import { deleteRule, fieldLabels, modeLabels, saveRule, type Rule } from "./api"
import { AiRuleAnalyzerModal } from "./AiRuleAnalyzerModal"
import { DuplicateIgnoreRulesCard } from "./DuplicateIgnoreRulesCard"
import { RuleEditor } from "./RuleEditor"
import { RulePreview } from "./RulePreview"

export function RulesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [params, setParams] = useSearchParams()
  const raw = params.get("tx")
  const tx = raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0
  const rules = useApiQuery<{ items: Rule[] }>("rules")
  const categories = useApiQuery<{ items: Category[] }>("categories")
  const [editor, setEditor] = useState<Rule | "new">()
  const [aiOpen, setAiOpen] = useState(false)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const ask = useConfirm()
  const items = rules.data?.items ?? []
  const active = items.filter((r) => r.enabled).length
  const editing = editor === "new" ? undefined : editor
  const ready = !!rules.data && !!categories.data && !busy
  const member = isBookMember()
  const aiEnabled = useApp().prefs.ai_enabled !== false

  function open(rule?: Rule | "new") {
    setError("")
    setEditor(rule)
  }

  const invalidateRules = () => client.invalidateQueries({
    predicate: (q) => { const k = String(q.queryKey[0]); return k === "rules" || k.startsWith("rules/preview") },
  })

  async function restoreRule(rule: Rule) {
    try {
      await saveRule({
        field: rule.field, mode: rule.mode, pattern: rule.pattern, type: rule.type,
        category_id: rule.category_id, priority: rule.priority, enabled: rule.enabled,
      })
      notify("已恢复规则")
    } catch (e) {
      notify(e instanceof Error ? `恢复失败，${e.message}` : "恢复失败")
    } finally {
      await invalidateRules()
    }
  }

  async function change(action: () => Promise<unknown>, message: string, undo?: () => void) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
      notify(message, undo ? { duration: 5000, action: { label: "撤销", onClick: undo } } : undefined)
      open()
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请重新核对")
    } finally {
      await invalidateRules()
      setBusy(false)
    }
  }

  async function remove(rule: Rule) {
    if (await ask({ title: "删除这条规则？", description: `「${rule.pattern}」将不再用于新交易，已分类的记录保持不变。`,
      confirmLabel: "删除规则", destructive: true })) {
      await change(() => deleteRule(rule), "已删除规则", () => void restoreRule(rule))
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!member && aiEnabled && <Button variant="soft" size="sm" disabled={!ready} onClick={() => setAiOpen(true)}><Sparkles size={14} />AI 分析归类</Button>}
          <Button variant="primary" size="sm" disabled={!ready} onClick={() => open("new")}><Plus size={15} />新建规则</Button>
        </div>
      ) : (
        <PageTopBar title="商户分类规则">
          {!member && aiEnabled && <Button variant="soft" disabled={!ready} onClick={() => setAiOpen(true)}><Sparkles size={15} />AI 分析归类</Button>}
          <Button variant="primary" disabled={!ready} onClick={() => open("new")}><Plus size={16} />新建规则</Button>
        </PageTopBar>
      )}
      {(rules.error || categories.error) && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--danger)]">
        {rules.error?.message || categories.error?.message}
        <Button variant="soft" onClick={() => { void rules.refetch(); void categories.refetch() }}>重试</Button>
      </div>}
      {error && !editor && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>自动分类</CardTitle>
            <span className="text-xs text-[var(--muted)]">已启用 {active} / {items.length}</span>
          </CardHeader>
          {rules.isPending ? <BentoSkeleton compact />
            : !items.length && !rules.error ? <EmptyState title="还没有规则" description="例如，把商户名称含「咖啡」的支出自动归到饮品。" />
            : <ul className="mt-2 grid min-w-0 gap-1">
              {items.map((rule) => (
                <li key={rule.id} className="flex min-w-0 items-center gap-2 py-3">
                  <div className="grid min-w-0 flex-1 gap-1">
                    <div className="text-sm font-medium wrap-anywhere">{rule.pattern}</div>
                    <div className="text-[12.5px] text-[var(--muted)] wrap-anywhere">
                      {fieldLabels[rule.field]}{modeLabels[rule.mode]}{rule.priority !== 100 && ` · 优先级 ${rule.priority}`}
                    </div>
                    <span className="text-[13px] text-[var(--ink-secondary)] wrap-anywhere">
                      {txTypeLabels[rule.type]} → {rule.category_name}{!rule.enabled && " · 已停用"}
                    </span>
                  </div>
                  <Switch checked={rule.enabled} disabled={busy} aria-label={`启用规则 ${rule.pattern}`}
                    onCheckedChange={(enabled) => change(() => saveRule({ ...rule, enabled }, rule), enabled ? "已启用规则" : "已停用规则")} />
                  <div className="flex shrink-0">
                    <Button disabled={!ready} size="icon" variant="icon" onClick={() => open(rule)} aria-label={`编辑规则 ${rule.pattern}`}><Pencil size={15} /></Button>
                    <Button disabled={busy} size="icon" variant="icon" onClick={() => remove(rule)} aria-label={`删除规则 ${rule.pattern}`}><Trash2 size={15} /></Button>
                  </div>
                </li>
              ))}
            </ul>}
        </Card>
        {raw !== null && !tx ? <Card><p role="alert">交易编号无效</p>
          <Button className="mt-3 self-start" onClick={() => setParams({})}>返回全部交易</Button></Card>
          : preview || !!tx ? <RulePreview key={`${tx}:${items.map((rule) => rule.id + rule.updated_at).join()}`} tx={tx}
            clearFilter={() => { setParams({}); setPreview(true) }} />
          : <Card>
            <CardHeader><CardTitle>历史未分类交易</CardTitle></CardHeader>
            <p className="mt-1 text-[12.5px] text-[var(--muted)]">用当前已启用的规则批量试匹配历史未分类流水，确认后再应用。</p>
            <Button className="mt-3 self-start" variant="soft" disabled={!active || busy} onClick={() => setPreview(true)}>预览匹配结果</Button>
          </Card>}
      </div>
      <DuplicateIgnoreRulesCard />
      {editor && <RuleEditor rule={editing} categories={categories.data?.items ?? []} busy={busy} error={error}
        onSave={(input) => change(() => saveRule(input, editing), "已保存规则")} close={() => open()} />}
      {aiEnabled && aiOpen && <AiRuleAnalyzerModal categories={categories.data?.items ?? []} close={() => setAiOpen(false)} onApplied={() => setPreview(false)} />}
    </div>
  )
}
