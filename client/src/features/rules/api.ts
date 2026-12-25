import { api, request } from "@/platform/bridge"
import type { CategoryType } from "@/types/api"

export type RuleInput = {
  field: "merchant" | "description"
  mode: "exact" | "contains"
  pattern: string
  type: CategoryType
  category_id: number
  priority: number
  enabled: boolean
}

export type Rule = RuleInput & {
  id: number
  category_name: string
  updated_at: string
}

export type Match = Pick<Rule, "id" | "updated_at" | "type" | "pattern" | "category_id" | "category_name"> & {
  amount_cents: number
  remark: string
  account_name: string
  occurred_on: string
  rule_id: number
  preview_token: string
}

export const fieldLabels = { merchant: "商户", description: "描述" }
export const modeLabels = { exact: "精确匹配", contains: "包含" }

export function saveRule(input: RuleInput, rule?: Rule): Promise<Rule> {
  const { field, mode, pattern, type, category_id, priority, enabled } = input
  const body = { field, mode, pattern: pattern.trim(), type, category_id, priority, enabled }
  return rule
    ? api(`rules/${rule.id}`, "PUT", { ...body, base_updated_at: rule.updated_at })
    : api("rules", "POST", body)
}

export function deleteRule(rule: Rule) {
  return api(`rules/${rule.id}`, "DELETE", { base_updated_at: rule.updated_at })
}

export async function previewRules(tx: number, before: number): Promise<{ items: Match[]; next_before_id: number }> {
  const params = tx ? `?tx=${tx}` : before ? `?before_id=${before}` : ""
  // Preview tokens and historical transaction details stay out of offline snapshots.
  return (await request("rules/preview" + params)).json()
}

export function applyRules(selection: Match[]): Promise<{ updated: number }> {
  const items = selection.map(({ id, updated_at, preview_token }) => ({ id, base_updated_at: updated_at, preview_token }))
  return api("rules/apply", "POST", { confirm: true, items })
}

export type ProposedCategory = { name: string; icon: string; type: CategoryType }

export type RuleProposal = {
  pattern: string
  field: "merchant" | "description"
  mode: "exact" | "contains"
  type: CategoryType
  category_id: number
  category_name: string
  new_category: ProposedCategory | null
  confidence: number
  reason: string
  matched_uncategorized_count: number
  matched_total_count: number
  sample_remarks: string[]
}

export type AnalyzeRulesResult = {
  source: "ai" | "local"
  message?: string
  analyzed_transactions: number
  uncategorized_count: number
  proposals: RuleProposal[]
}

export type ApplyAIRulesRequest = {
  create_categories: boolean
  create_rules: boolean
  apply_to_uncategorized: boolean
  items: Array<{
    pattern: string
    field: "merchant" | "description"
    mode: "exact" | "contains"
    type: CategoryType
    category_id?: number
    new_category?: { name: string; icon: string }
    priority?: number
  }>
}

export type ApplyAIRulesResult = {
  created_categories: number
  created_rules: number
  classified_transactions: number
}

export function analyzeRules(opts: { use_ai: boolean; allow_create_category: boolean }): Promise<AnalyzeRulesResult> {
  return api("ai/analyze-rules", "POST", opts)
}

export function applyAIRules(body: ApplyAIRulesRequest): Promise<ApplyAIRulesResult> {
  return api("rules/ai-apply", "POST", body)
}
