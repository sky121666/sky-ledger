// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  RULE_FLYWHEEL_STORAGE_KEY,
  dismissRuleSuggestion,
  extractMerchantKeyword,
  markRuleSaved,
  matchLocalRuleForRemark,
  recordAiCorrection,
  type MerchantRule,
} from "./ruleFlywheel"

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
})

describe("extractMerchantKeyword", () => {
  it("trims platform prefixes, amounts, dates, and store suffixes", () => {
    expect(extractMerchantKeyword("美团-瑞幸咖啡 18.5元")).toBe("瑞幸咖啡")
    expect(extractMerchantKeyword("支付宝-星巴克 2026-12-27 ¥35.00")).toBe("星巴克")
    expect(extractMerchantKeyword("支付宝-美团外卖-麦当劳 12月27日 29.9元")).toBe("麦当劳")
    expect(extractMerchantKeyword("微信支付：喜茶(国贸店) 14:30")).toBe("喜茶")
    expect(extractMerchantKeyword("瑞幸咖啡 · 生椰拿铁")).toBe("瑞幸咖啡")
    expect(extractMerchantKeyword("KFC 32.5")).toBe("KFC")
  })

  it("returns empty string for pure numbers, punctuation, or single characters", () => {
    expect(extractMerchantKeyword("")).toBe("")
    expect(extractMerchantKeyword("   ")).toBe("")
    expect(extractMerchantKeyword("123.45")).toBe("")
    expect(extractMerchantKeyword("¥99.00 2026-12-27")).toBe("")
    expect(extractMerchantKeyword("店")).toBe("")
    expect(extractMerchantKeyword("，。！")).toBe("")
  })
})

describe("recordAiCorrection / dismissRuleSuggestion / markRuleSaved", () => {
  it("suggests only when the same (keyword, categoryId) hits count >= 2", () => {
    const first = recordAiCorrection({ keyword: "瑞幸", categoryId: 4, accountId: 2 })
    expect(first).toEqual({
      shouldSuggest: false,
      keyword: "瑞幸",
      categoryId: 4,
      accountId: 2,
      count: 1,
    })

    // Different category does not increment the first pair
    const otherCat = recordAiCorrection({ keyword: "瑞幸", categoryId: 5 })
    expect(otherCat.shouldSuggest).toBe(false)
    expect(otherCat.count).toBe(1)

    // Second correction for same (keyword, categoryId) triggers suggestion
    const second = recordAiCorrection({ keyword: "瑞幸", categoryId: 4, accountId: 2 })
    expect(second).toEqual({
      shouldSuggest: true,
      keyword: "瑞幸",
      categoryId: 4,
      accountId: 2,
      count: 2,
    })

    // Persisted in localStorage under RULE_FLYWHEEL_STORAGE_KEY
    const raw = localStorage.getItem(RULE_FLYWHEEL_STORAGE_KEY)
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!).counts["瑞幸::4"]).toBe(2)
  })

  it("stops suggesting after dismissRuleSuggestion", () => {
    recordAiCorrection({ keyword: "星巴克", categoryId: 4 })
    dismissRuleSuggestion("星巴克")
    const second = recordAiCorrection({ keyword: "星巴克", categoryId: 4 })
    expect(second.count).toBe(2)
    expect(second.shouldSuggest).toBe(false)
  })

  it("stops suggesting after markRuleSaved (case-insensitive)", () => {
    recordAiCorrection({ keyword: "Starbucks", categoryId: 4 })
    markRuleSaved("starbucks")
    const second = recordAiCorrection({ keyword: "Starbucks", categoryId: 4 })
    expect(second.count).toBe(2)
    expect(second.shouldSuggest).toBe(false)
  })
})

describe("matchLocalRuleForRemark", () => {
  const rules: MerchantRule[] = [
    { id: 1, pattern: "咖啡", category_id: 3, priority: 10, enabled: true, mode: "contains", type: "expense" },
    { id: 2, pattern: "瑞幸", category_id: 4, account_id: 9, priority: 50, enabled: true, mode: "contains", type: "expense" },
    { id: 3, pattern: "^美团.*外卖$", category_id: 6, priority: 80, enabled: true, mode: "regex", type: "expense" },
    { id: 4, pattern: "瑞幸", category_id: 7, priority: 99, enabled: false, mode: "contains", type: "expense" },
    { id: 5, pattern: "[invalid-regex", category_id: 8, priority: 100, enabled: true, mode: "regex", type: "expense" },
  ]

  it("picks highest-priority enabled rule first and returns categoryId + accountId", () => {
    const match = matchLocalRuleForRemark("美团-瑞幸咖啡", rules, "expense")
    expect(match).toEqual({
      rule: rules[1],
      categoryId: 4,
      accountId: 9,
    })
  })

  it("supports regex matching and safely skips invalid regex patterns", () => {
    const match = matchLocalRuleForRemark("美团专送外卖", rules, "expense")
    expect(match?.rule.id).toBe(3)
    expect(match?.categoryId).toBe(6)
  })

  it("filters by tx type when provided and returns null when unmatched", () => {
    expect(matchLocalRuleForRemark("瑞幸咖啡", rules, "income")).toBeNull()
    expect(matchLocalRuleForRemark("完全无关商户", rules, "expense")).toBeNull()
    expect(matchLocalRuleForRemark("   ", rules)).toBeNull()
  })
})
