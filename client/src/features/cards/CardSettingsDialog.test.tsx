// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react"
import { expect, it } from "vitest"
import { button, click, fill, mount } from "./test/fixtures"

it("保存手填、保底、比例基点和期初，不写余额", async () => {
  const { writes } = mount()
  await screen.findByText("今天还款")
  click("账单设置")
  fill("每月还款日", "12")
  fill("最低还款比例（%）", "100.01")
  click("保存设置")
  expect(screen.getByRole("alert").textContent).toContain("不能超过")
  expect(writes()).toHaveLength(0)
  fill("最低还款比例（%）", "5.25")
  fill("保底金额（元）", "6.66")
  fill("本期银行最低还款额（元，可选）", "12.01")
  fill("期初欠款（元）", "45.67")
  click("保存设置")
  expect(await screen.findByText("本期最低额（手填）")).toBeTruthy()
  expect(writes()).toHaveLength(1)
  expect(writes()[0]).toMatchObject({ method: "PUT", url: "/api/v1/liabilities/cards/3", body: {
    version: 1, statement_day: 31, due_day: 12, minimum_bps: 525,
    minimum_floor_cents: 666, manual_minimum_cents: 1201, opening_cents: 4567,
  } })
})

it("版本冲突保留输入，取消后支持手动刷新", async () => {
  const { reads } = mount({ fail: true })
  await screen.findByText("今天还款")
  click("账单设置")
  fill("期初欠款（元）", "68.79")
  click("保存设置")
  expect((await screen.findByRole("alert")).textContent).toContain("设置冲突")
  expect(screen.getByDisplayValue("68.79")).toBeTruthy()
  click("取消")
  click("刷新账单")
  await waitFor(() => expect(reads().filter((url) => url.endsWith("cards/3"))).toHaveLength(2))
})

it("隐私模式遮住明细和设置金额，转账不预填", async () => {
  mount({ hidden: true })
  await screen.findByText("今天还款")
  expect(document.body.textContent).not.toContain("¥")
  click("账单设置")
  expect(screen.queryByDisplayValue("10.00", { exact: true })?.getAttribute("name")).toBe("rate")
  expect(screen.queryByLabelText("期初欠款（元）")).toBeNull()
  click("取消")
  click("转账还款")
  expect((screen.getByLabelText("金额（元）") as HTMLInputElement).value).toBe("")
})

it("超出前端安全整数范围的备份金额不转成近似设置回写", async () => {
  mount({ unsafe: true })
  expect((await screen.findByRole("alert")).textContent).toContain("超出安全范围")
  expect((button("账单设置") as HTMLButtonElement).disabled).toBe(true)
})
