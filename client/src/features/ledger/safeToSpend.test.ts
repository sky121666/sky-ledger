import { describe, expect, it } from "vitest"
import type { WidgetsBundle } from "@/types/api"
import { computeSafeToSpend, deriveSafeToSpendFromBundle, formatSafeToSpendFormula } from "./safeToSpend"

describe("computeSafeToSpend", () => {
  it("以整数分精确计算可支配余额与刚性待付总额", () => {
    const res = computeSafeToSpend({
      liquidCents: 1250050,
      dueInstallmentsCents: 300000,
      dueSubscriptionsCents: 12800,
      savingsGapCents: 200000,
    })
    expect(res).toEqual({
      safeCents: 737250,
      obligationsCents: 512800,
      breakdown: {
        liquidCents: 1250050,
        dueInstallmentsCents: 300000,
        dueSubscriptionsCents: 12800,
        savingsGapCents: 200000,
      },
    })
  })

  it("待付超过活期时允许返回负数，并忽略负待付或非法数值", () => {
    const res = computeSafeToSpend({
      liquidCents: 50000,
      dueInstallmentsCents: 80000,
      dueSubscriptionsCents: -500,
      savingsGapCents: Number.NaN,
    })
    expect(res.obligationsCents).toBe(80000)
    expect(res.safeCents).toBe(-30000)
    expect(res.breakdown).toEqual({
      liquidCents: 50000,
      dueInstallmentsCents: 80000,
      dueSubscriptionsCents: 0,
      savingsGapCents: 0,
    })
  })

  it("从 WidgetsBundle 汇总活期账户并扣除本月待还账单", () => {
    const bundle = {
      accounts_preview: [
        { id: 1, name: "现金", type: "cash", icon: "banknote", balance_cents: 40000, is_liability: false },
        { id: 2, name: "招商储蓄卡", type: "bank", icon: "landmark", balance_cents: 260000, is_liability: false },
        { id: 3, name: "微信零钱", type: "wallet", icon: "wallet", balance_cents: 50000, is_liability: false },
        { id: 4, name: "基金", type: "investment", icon: "trending-up", balance_cents: 900000, is_liability: false },
        { id: 5, name: "信用卡", type: "credit", icon: "credit-card", balance_cents: 100000, is_liability: true },
      ],
      alerts: {
        expiring_soon_count: 0,
        expired_count: 0,
        restock_count: 0,
        upcoming_bills_count: 2,
        upcoming_bills_cents: 120000,
      },
    } as WidgetsBundle

    const res = deriveSafeToSpendFromBundle(bundle, { dueSubscriptionsCents: 1990 })
    expect(res).toEqual({
      safeCents: 228010,
      obligationsCents: 121990,
      breakdown: {
        liquidCents: 350000,
        dueInstallmentsCents: 120000,
        dueSubscriptionsCents: 1990,
        savingsGapCents: 0,
      },
    })
  })

  it("缺少账户和净资产快照时返回 null，格式化支持隐私遮蔽", () => {
    expect(deriveSafeToSpendFromBundle({} as WidgetsBundle)).toBeNull()
    const res = computeSafeToSpend({ liquidCents: 100000, dueInstallmentsCents: 20000, dueSubscriptionsCents: 5000 })
    const fmt = (c: number) => `¥${(c / 100).toFixed(2)}`
    expect(formatSafeToSpendFormula(res, fmt, false)).toBe("活期 ¥1000.00 - 本月待还 ¥200.00 - 固定订阅 ¥50.00")
    expect(formatSafeToSpendFormula(res, fmt, true)).toBe("活期 •••• - 本月待还 •••• - 固定订阅 ••••")
  })
})
