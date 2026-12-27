import { expect } from "@playwright/test"
import { checkBalance, create, put, read, test } from "./expansion-flows.fixture"

test("P3 手填小票校验一分差额，按折后分类拆账，只入库勾选商品，重试不重复", async ({ page, book }) => {
  const { account, category } = book
  await page.goto("/#/inventory")
  await expect(page.getByText("还没有录入物品")).toBeVisible()
  await page.getByRole("link", { name: "小票识别" }).click()
  const main = page.getByRole("main")
  await main.getByLabel("商户（可选）").fill("巷口杂货铺")
  await main.getByLabel("商品名 1").fill("燕麦奶")
  await main.getByLabel("数量 1").fill("2")
  await main.getByLabel("单位 1").fill("盒")
  await main.getByLabel("行金额 1").fill("6.01")
  await main.getByRole("combobox", { name: "支出分类 1" }).click()
  await page.getByRole("option", { name: "餐饮", exact: true }).click()
  await main.getByRole("switch", { name: "商品 1 入库" }).click()
  await main.getByRole("button", { name: "添加商品" }).click()
  await main.getByLabel("商品名 2").fill("抹布")
  await main.getByLabel("行金额 2").fill("4.00")
  await main.getByRole("combobox", { name: "支出分类 2" }).click()
  await page.getByRole("option", { name: "购物", exact: true }).click()
  await main.getByLabel("整单优惠（元）").fill("0.02")
  const paid = main.getByLabel("实付（元）")
  const save = main.getByRole("button", { name: "保存一笔支出并入库 1 项" })
  await paid.fill("9.98")
  await expect(main.getByText("实付少 ¥0.01")).toBeVisible()
  await expect(save).toBeDisabled()
  await paid.fill("9.99")
  await expect(main.getByText("金额一致")).toBeVisible()
  await expect(main.getByText("¥6.00", { exact: true })).toBeVisible()
  await expect(main.getByText("¥3.99", { exact: true })).toBeVisible()
  await save.click()
  await expect(page.getByText(/日用卡 支出 ¥9\.99，共 2 个分类。另将 1 项商品加入库存/)).toBeVisible()
  expect((await read(page, "transactions")).total).toBe(0)
  expect((await read(page, "inventory")).items).toEqual([])
  const [submitted] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/inventory/shopping")),
    page.getByRole("button", { name: "确认记账", exact: true }).click(),
  ])
  expect(submitted.status()).toBe(201)
  const allocations = [{ category_id: category("餐饮"), amount_cents: 600 }, { category_id: category("购物"), amount_cents: 399 }]
  const result = await submitted.json()
  expect(result).toMatchObject({ replayed: false, stock_count: 1, allocations })
  const id = result.transaction_id
  await expect(main.getByText(/已记 1 笔支出，入库 1 项/)).toBeVisible()
  const history = main.locator("details").filter({ hasText: "巷口杂货铺" })
  await history.locator("summary").click()
  await expect(history.getByRole("listitem")).toContainText(["燕麦奶 × 2盒 · 已入库", "抹布 × 1件"])
  await expect(history.getByRole("link", { name: "查看交易记录" })).toHaveAttribute("href", `#/tools/history?tx=${id}`)

  const key = await submitted.request().headerValue("Idempotency-Key")
  expect(key).toBeTruthy()
  const replay = await page.request.post("/api/v1/inventory/shopping", {
    headers: { "Idempotency-Key": key! }, data: submitted.request().postDataJSON(),
  })
  expect(replay.status()).toBe(201)
  expect(await replay.json()).toEqual({ ...result, replayed: true })
  expect(await read(page, "inventory/shopping")).toMatchObject({
    total: 1, items: [{ transaction_id: id, active: true, receipt: { amount_cents: 999, discount_cents: 2 } }],
  })
  expect(await read(page, "transactions")).toMatchObject({
    total: 1, items: [{ id, account_id: account, type: "expense", remark: "巷口杂货铺", amount_cents: 999 }],
  })
  expect((await read(page, `transactions/${id}/splits`)).items).toEqual(allocations)
  await checkBalance(page, account, 9001)
  await main.getByRole("link", { name: "返回物品" }).click()
  await expect(main.getByText("燕麦奶", { exact: true })).toBeVisible()
  await expect(main.getByText("抹布", { exact: true })).toHaveCount(0)
  expect((await read(page, "inventory")).items).toMatchObject([
    { name: "燕麦奶", unit: "盒", total_quantity: 2, batches: [{ quantity: 2 }] },
  ])
})

test("P3 跨年拆分退款按到账月冲减，月报与本地查账按分类逐笔复算", async ({ page, book }) => {
  const { account, today, month, year, category } = book
  const food = category("餐饮")
  const goods = category("购物")
  const expense = { type: "expense", account_id: account, occurred_on: today, category_id: goods }
  const old = await create(page, "transactions", {
    ...expense, occurred_on: `${Number(year) - 1}-12-31`, amount_cents: 1001, remark: "去年采购", category_id: food,
  })
  await put(page, `transactions/${old.id}/splits`, {
    base_updated_at: old.updated_at, refund_versions: {},
    items: [{ category_id: food, amount_cents: 601 }, { category_id: goods, amount_cents: 400 }],
  })
  const refund = await create(page, "transactions", {
    type: "income", account_id: account, occurred_on: today, refund_of_id: old.id, amount_cents: 333, remark: "跨年退货",
  })
  const current = await create(page, "transactions", { ...expense, amount_cents: 456, remark: "当月纸巾" })
  await create(page, "transactions", { ...expense, amount_cents: 980, remark: "代买水杯", exclude_from_stats: true })
  await put(page, "budgets/monthly", { month, limit_cents: 300 })
  await put(page, "budgets/categories", { month, category_id: goods, limit_cents: 300 })
  await page.goto("/#/analytics")
  await page.getByRole("button", { name: "更多功能" }).click()
  await page.getByRole("menuitem", { name: "月度报告" }).click()
  const report = page.locator("section").filter({ has: page.getByRole("heading", { name: "自动月报" }) })
  await expect(report).toContainText("1 笔交易 · 1 笔退款")
  await expect(report).toContainText("本月总预算还剩 ¥1.77")
  await expect(report).toContainText("超分类预算 ¥0.23")
  await expect(report.locator("p", { hasText: /^净支出$/ }).locator("+ strong")).toHaveText("−¥1.23")
  expect(await read(page, `analytics/insights?month=${month}`)).toMatchObject({
    current: { income_cents: 0, expense_cents: 123, balance_cents: -123, tx_count: 1, refund_count: 1 },
    categories: expect.arrayContaining([
      expect.objectContaining({ category_id: goods, expense_cents: 323 }),
      expect.objectContaining({ category_id: food, expense_cents: -200 }),
    ]),
  })

  await page.getByRole("link", { name: "返回统计" }).click()
  await page.getByRole("button", { name: "更多功能" }).click()
  await page.getByRole("menuitem", { name: "智能查账" }).click()
  const ask = page.locator("section").filter({ has: page.getByRole("heading", { name: "问账本" }) })
  const aiSwitch = ask.getByRole("switch", { name: "AI 语义解析" })
  await expect(aiSwitch).toBeChecked()
  await aiSwitch.click()
  await expect(aiSwitch).not.toBeChecked()
  await ask.getByLabel("查账问题").fill("本月购物花了多少钱？")
  const [intent, answer] = await Promise.all([
    page.waitForResponse("**/api/v1/ai/insight-intent"),
    page.waitForResponse("**/api/v1/analytics/insights/query"),
    ask.getByRole("button", { name: "查账", exact: true }).click(),
  ])
  expect(intent.status()).toBe(200)
  expect(await intent.json()).toMatchObject({ source: "local", intent: { keyword: "购物", metric: "expense" } })
  expect(answer.status()).toBe(200)
  expect(await answer.json()).toMatchObject({
    match: "category", amount_cents: 323, tx_count: 1, refund_count: 1,
    items: [{ id: current.id, amount_cents: 456 }, { id: refund.id, refund_of_id: old.id, amount_cents: -133 }],
  })
  await expect(ask.getByText("分类份额「购物」 · 净支出")).toBeVisible()
  await expect(ask.getByText("¥3.23", { exact: true })).toBeVisible()
  await ask.locator("summary").filter({ hasText: "1 笔交易 · 1 笔退款" }).click()
  await expect(ask.getByRole("link")).toHaveCount(2)
  await expect(ask.getByRole("link", { name: /当月纸巾/ })).toContainText("净支出 ¥4.56")
  const line = ask.getByRole("link", { name: /跨年退货/ })
  await expect(line).toContainText("退款 −¥1.33")
  await line.click()
  await expect(page).toHaveURL(`/#/tools/history?tx=${refund.id}`)
  await expect(page.getByText("当前版本", { exact: true })).toBeVisible()
})
