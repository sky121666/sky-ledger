// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { client, invalidateDomainQueries } from "./core"

afterEach(() => client.clear())

it("invalidateDomainQueries 仅失效关联域，跳过 status、preferences 与无关缓存", async () => {
  const keys = [
    "status",
    "preferences",
    "categories?type=expense",
    "inventory?tab=all&q=",
    "widgets/bundle?month=2026-12",
  ]
  for (const key of keys) {
    client.setQueryData([key], { ok: true })
  }

  await invalidateDomainQueries("inventory/items")

  expect(client.getQueryState(["status"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["preferences"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["categories?type=expense"])?.isInvalidated).toBe(false)
  expect(client.getQueryState(["inventory?tab=all&q="])?.isInvalidated).toBe(true)
  expect(client.getQueryState(["widgets/bundle?month=2026-12"])?.isInvalidated).toBe(true)
})

it("交易写入刷新拆分、智能查账和资产缓存，保留无关缓存", async () => {
  const affected = ["transactions/8/history", "splits", "insights/monthly", "assets/holdings", "accounts", "inventory/shopping", "rules/preview"]
  const untouched = ["status", "preferences", "devices", "inventory"]
  for (const key of [...affected, ...untouched]) client.setQueryData([key], {})
  await invalidateDomainQueries("transactions/8")
  for (const key of affected) expect(client.getQueryState([key])?.isInvalidated).toBe(true)
  for (const key of untouched) expect(client.getQueryState([key])?.isInvalidated).toBe(false)
})

it("订阅与预算变更会刷新月报和现金流", async () => {
  const affected = ["analytics/insights?month=2026-03", "analytics/cash-flow", "budgets/plans/subscriptions"]
  for (const key of affected) client.setQueryData([key], {})
  await invalidateDomainQueries("budgets")
  for (const key of affected) expect(client.getQueryState([key])?.isInvalidated).toBe(true)
})
