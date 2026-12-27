import type { CategoryType, TxType } from "@/types/api"

export const RULE_FLYWHEEL_STORAGE_KEY = "sky_ledger_rule_flywheel_v1"

export type MerchantRule = {
  id: number
  pattern: string
  category_id: number
  priority: number
  enabled: boolean
  field?: "merchant" | "description"
  mode?: "exact" | "contains" | "regex" | "starts_with"
  type?: CategoryType
  category_name?: string
  account_id?: number | null
}

export type LocalRuleMatch = {
  rule: MerchantRule
  categoryId: number
  accountId?: number
}

export type AiCorrectionInput = {
  keyword: string
  categoryId: number
  accountId?: number
}

export type RuleFlywheelSuggestion = {
  shouldSuggest: boolean
  keyword: string
  categoryId: number
  accountId?: number
  count: number
}

type FlywheelStore = {
  counts: Record<string, number>
  dismissed: Record<string, number>
  saved: Record<string, number>
}

const PREFIX_RE = /^(?:美团外卖|美团|支付宝|微信支付|微信|饿了么|抖音|拼多多|京东|淘宝|天猫|云闪付|银联|apple\s*pay|paypal)[\s\-—–:：/_·]+/i
const DATE_RE = /(?:\b\d{4}[./-]\d{1,2}[./-]\d{1,2}\b|\b\d{1,2}[/-]\d{1,2}\b|\d{4}年\d{1,2}月\d{1,2}[日号]?|\d{1,2}月\d{1,2}[日号]?)/g
const TIME_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g
const AMOUNT_RE = /(?:[¥￥$]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:元|块|(?:rmb|cny|usd)\b)|(?:^|\s)\d+(?:\.\d+)?(?=\s|$))/gi
const STORE_SUFFIX_RE = /[（(][^()（）]*店[)）]$/
const EDGE_PUNCT_RE = /^[\s\-—–:：/_·,，.。()（）[\]【】]+|[\s\-—–:：/_·,，.。()（）[\]【】]+$/g
const NON_WORD_ONLY_RE = /^[\p{N}\p{P}\p{S}\s]+$/u

export function extractMerchantKeyword(remark: string): string {
  const trimmed = remark.trim()
  if (!trimmed) return ""
  const sep = trimmed.indexOf(" · ")
  let text = (sep >= 0 ? trimmed.slice(0, sep) : trimmed).trim()
  if (!text) text = trimmed

  // Strip chained platform prefixes such as "支付宝-美团-瑞幸咖啡"
  let prev = ""
  while (text && text !== prev) {
    prev = text
    const stripped = text.replace(PREFIX_RE, "").trim()
    if (stripped) text = stripped
  }

  text = text
    .replace(DATE_RE, " ")
    .replace(TIME_RE, " ")
    .replace(AMOUNT_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(STORE_SUFFIX_RE, "")
    .replace(EDGE_PUNCT_RE, "")
    .trim()

  const chars = Array.from(text)
  if (chars.length < 2 || NON_WORD_ONLY_RE.test(text)) return ""
  return chars.length > 24 ? chars.slice(0, 24).join("").trim() : text
}

function emptyStore(): FlywheelStore {
  return { counts: {}, dismissed: {}, saved: {} }
}

function readStore(): FlywheelStore {
  try {
    if (typeof localStorage === "undefined") return emptyStore()
    const raw = localStorage.getItem(RULE_FLYWHEEL_STORAGE_KEY)
    if (!raw) return emptyStore()
    const parsed = JSON.parse(raw) as Partial<FlywheelStore>
    return {
      counts: parsed.counts && typeof parsed.counts === "object" ? { ...parsed.counts } : {},
      dismissed: parsed.dismissed && typeof parsed.dismissed === "object" ? { ...parsed.dismissed } : {},
      saved: parsed.saved && typeof parsed.saved === "object" ? { ...parsed.saved } : {},
    }
  } catch {
    return emptyStore()
  }
}

function writeStore(store: FlywheelStore) {
  try {
    if (typeof localStorage === "undefined") return
    localStorage.setItem(RULE_FLYWHEEL_STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function normalizeKey(keyword: string): string {
  return keyword.trim().toLowerCase()
}

export function recordAiCorrection(input: AiCorrectionInput): RuleFlywheelSuggestion {
  const keyword = input.keyword.trim()
  const key = normalizeKey(keyword)
  if (!key) {
    return {
      shouldSuggest: false,
      keyword: "",
      categoryId: input.categoryId,
      accountId: input.accountId,
      count: 0,
    }
  }
  const store = readStore()
  const pairKey = `${key}::${input.categoryId}`
  const count = (store.counts[pairKey] ?? 0) + 1
  store.counts[pairKey] = count
  writeStore(store)
  const blocked = Boolean(store.dismissed[key] || store.saved[key])
  return {
    shouldSuggest: count >= 2 && !blocked,
    keyword,
    categoryId: input.categoryId,
    accountId: input.accountId,
    count,
  }
}

export function dismissRuleSuggestion(keyword: string): void {
  const key = normalizeKey(keyword)
  if (!key) return
  const store = readStore()
  store.dismissed[key] = Date.now()
  writeStore(store)
}

export function markRuleSaved(keyword: string): void {
  const key = normalizeKey(keyword)
  if (!key) return
  const store = readStore()
  store.saved[key] = Date.now()
  writeStore(store)
}

function ruleMatchesText(rule: MerchantRule, text: string): boolean {
  const pattern = rule.pattern.trim()
  if (!pattern) return false
  const mode = rule.mode ?? "contains"
  if (mode === "regex") {
    try {
      return new RegExp(pattern, "i").test(text)
    } catch {
      return false
    }
  }
  const loweredText = text.toLowerCase()
  const loweredPattern = pattern.toLowerCase()
  if (mode === "exact") return loweredText === loweredPattern
  if (mode === "starts_with") return loweredText.startsWith(loweredPattern)
  return loweredText.includes(loweredPattern)
}

export function matchLocalRuleForRemark(
  remark: string,
  rules: MerchantRule[],
  type?: TxType,
): LocalRuleMatch | null {
  if (!remark.trim() || !rules.length) return null
  const sep = remark.indexOf(" · ")
  const merchant = (sep < 0 ? remark : remark.slice(0, sep)).trim()
  const description = (sep < 0 ? remark : remark.slice(sep + 3)).trim()

  const candidates = rules
    .filter((r) => r.enabled && (!type || !r.type || r.type === type))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))

  for (const rule of candidates) {
    const target = rule.field === "description" ? description : merchant
    if (ruleMatchesText(rule, target)) {
      return {
        rule,
        categoryId: rule.category_id,
        accountId: rule.account_id ?? undefined,
      }
    }
  }
  return null
}
