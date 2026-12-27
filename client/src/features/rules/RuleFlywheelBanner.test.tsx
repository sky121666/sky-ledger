// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { client } from "@/core"
import { setActiveSyncUser } from "@/platform/bridge"
import { button, fetchMock, fill, mount, sample, writes } from "@/test/quickEntry"
import type { Rule } from "./api"
import { RuleFlywheelBanner } from "./RuleFlywheelBanner"
import { recordAiCorrection } from "./ruleFlywheel"

beforeEach(() => {
  localStorage.clear()
  setActiveSyncUser(1)
})

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  setActiveSyncUser(0)
  vi.restoreAllMocks()
})

it("RuleFlywheelBanner saves rule via POST /api/v1/rules and shows feedback", async () => {
  const onDismiss = vi.fn()
  const onSaved = vi.fn()
  fetchMock.mockResolvedValueOnce(Response.json({ id: 9, pattern: "瑞幸" }))
  render(
    <RuleFlywheelBanner
      suggestion={{ keyword: "瑞幸", categoryId: 4, categoryName: "饮品", type: "expense", count: 2 }}
      onSaved={onSaved}
      onDismiss={onDismiss}
    />,
  )
  expect(screen.getByText("记住规则：「瑞幸」→ 饮品")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "记住" }))
  await screen.findByText("已记住规则：「瑞幸」→ 饮品")
  expect(onSaved).toHaveBeenCalledOnce()
  expect(writes()).toMatchObject([
    {
      url: "/api/v1/rules",
      body: {
        field: "merchant",
        mode: "contains",
        pattern: "瑞幸",
        type: "expense",
        category_id: 4,
        priority: 100,
        enabled: true,
      },
    },
  ])
  // Marked saved so subsequent corrections will not suggest again
  expect(recordAiCorrection({ keyword: "瑞幸", categoryId: 4 }).shouldSuggest).toBe(false)
})

it("RuleFlywheelBanner dismisses suggestion and persists dismissal", () => {
  const onDismiss = vi.fn()
  render(
    <RuleFlywheelBanner
      suggestion={{ keyword: "星巴克", categoryId: 4, categoryName: "饮品", type: "expense", count: 2 }}
      onDismiss={onDismiss}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: "忽略" }))
  expect(onDismiss).toHaveBeenCalledOnce()
  expect(recordAiCorrection({ keyword: "星巴克", categoryId: 4 }).shouldSuggest).toBe(false)
})

it("QuickEntry shows 本地规则 badge on 0ms local rule match", async () => {
  const rule: Rule = {
    id: 11, type: "expense", pattern: "瑞幸", field: "merchant", mode: "contains",
    category_id: 4, category_name: "交通", priority: 50, enabled: true, updated_at: "2026-12-01T10:00:00Z",
  }
  client.setQueryData(["rules"], { items: [rule] })
  mount({ ...sample, remark: "" })
  fill("备注", "美团-瑞幸咖啡")
  await screen.findByText("本地规则")
  expect(button("交通").getAttribute("aria-pressed")).toBe("true")
  expect(fetchMock).not.toHaveBeenCalled()
})

it("QuickEntry surfaces RuleFlywheelBanner after 2nd AI correction on save-and-continue", async () => {
  // Simulate 1 prior AI correction for "瑞幸" -> category 4 (交通)
  recordAiCorrection({ keyword: "瑞幸", categoryId: 4 })
  mount({ ...sample, remark: "" })
  fireEvent.click(button("AI 一句话 / 小票识别"))
  const aiInput = screen.getByPlaceholderText("例如：昨天午饭 28 元")
  fireEvent.change(aiInput, { target: { value: "美团-瑞幸 18.5" } })
  fetchMock.mockResolvedValueOnce(Response.json({
    source: "ai",
    draft: {
      type: "expense",
      amount_cents: 1850,
      occurred_on: "2026-12-27",
      remark: "美团-瑞幸 18.5元",
      suggested_category_id: 3,
      suggested_account_id: 1,
    },
  }))
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  expect(await screen.findByText("已回填")).toBeTruthy()
  expect(button("餐饮").getAttribute("aria-pressed")).toBe("true")
  // User manually overrides category to 交通 (id 4)
  fireEvent.click(button("交通"))
  fireEvent.click(button("保存并继续"))
  await screen.findByText("记住规则：「瑞幸」→ 交通")
})
