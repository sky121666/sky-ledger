import { expect, type Page } from "@playwright/test"
import { checkBalance, create, ledgerRow, put, read, test } from "./expansion-flows.fixture"
import "./expansion-flows.sharing"
import "./expansion-flows.analysis"
import "./expansion-flows.tools"

function categoryBudget(page: Page, name: string) {
  return page.getByRole("main").getByRole("button").filter({ has: page.getByRole("heading", { name, exact: true }) })
}

test("P2 → P4 一笔多分类部分退款，余额、分类预算、月度统计和年报逐分一致", async ({ page, book }) => {
  const { account, today, month, year, category } = book
  const food = category("餐饮")
  const goods = category("购物")
  await put(page, "budgets/monthly", { month, limit_cents: 800 })
  await put(page, "budgets/categories", { month, category_id: food, limit_cents: 500 })
  await put(page, "budgets/categories", { month, category_id: goods, limit_cents: 300 })
  const original = await create(page, "transactions", {
    account_id: account, occurred_on: today, type: "expense", amount_cents: 1001, remark: "午餐和纸巾", category_id: food,
  })
  const splits = [{ category_id: food, amount_cents: 601 }, { category_id: goods, amount_cents: 400 }]
  await put(page, `transactions/${original.id}/splits`, {
    base_updated_at: original.updated_at, refund_versions: {}, items: splits,
  })
  await checkBalance(page, account, 8999)
  await page.goto(`/#/budgets?month=${month}`)
  await expect(categoryBudget(page, "餐饮")).toContainText("已花 ¥6.01 / ¥5.00")
  await expect(categoryBudget(page, "购物")).toContainText("已花 ¥4.00 / ¥3.00")
  await expect(categoryBudget(page, "购物").getByText("超支", { exact: true })).toBeVisible()

  const nav = page.getByRole("navigation", { name: "主导航" })
  await nav.getByRole("link", { name: "明细" }).click()
  const row = ledgerRow(page, original.remark)
  await row.getByText(original.remark, { exact: true }).click()
  await page.getByRole("button", { name: "发起退款 / 报销" }).click()
  const refund = page.getByRole("dialog", { name: "退款 / 报销", exact: true })
  await expect(refund.getByLabel("金额（元）")).toHaveValue("10.01")
  await refund.getByLabel("金额（元）").fill("3.33")
  await refund.getByRole("button", { name: "保存", exact: true }).click()
  await expect(refund).toBeHidden()
  await expect(row.getByText("已退 ¥3.33")).toBeVisible()
  await expect(ledgerRow(page, "午餐和纸巾 退款").getByText("退款/报销")).toBeVisible()
  await checkBalance(page, account, 9332)
  expect(await read(page, "transactions")).toMatchObject({
    total: 2, income_cents: 0, expense_cents: 668,
    items: [{ refund_of_id: original.id, amount_cents: 333 }, { id: original.id, amount_cents: 1001, refunded_cents: 333 }],
  })
  expect((await read(page, `transactions/${original.id}/splits`)).items).toEqual(splits)

  // 333 分按 601:400 退款，余分归餐饮，分别冲减 200 和 133 分。返回原页也必须刷新缓存。
  await nav.getByRole("link", { name: "预算" }).click()
  await expect(categoryBudget(page, "餐饮")).toContainText("已花 ¥4.01 / ¥5.00")
  await expect(categoryBudget(page, "购物")).toContainText("已花 ¥2.67 / ¥3.00")
  await expect(categoryBudget(page, "购物").getByText("剩余", { exact: true })).toBeVisible()
  await expect(page.getByRole("main").getByText("¥6.68", { exact: true })).toBeVisible()
  expect(await read(page, `budgets?month=${month}`)).toMatchObject({
    monthly: { spent_cents: 668, remaining_cents: 132, status: "normal" },
    categories: [
      { category_id: food, spent_cents: 401, remaining_cents: 99, status: "normal" },
      { category_id: goods, spent_cents: 267, remaining_cents: 33, status: "near" },
    ],
  })

  await nav.getByRole("link", { name: "统计" }).click()
  for (const [name, amount] of [["餐饮", "¥4.01"], ["购物", "¥2.67"]]) {
    const rank = page.getByRole("main").getByRole("button").filter({ has: page.getByText(name, { exact: true }) })
    await expect(rank.getByText(amount, { exact: true })).toBeVisible()
  }
  const breakdown = {
    total_cents: 668,
    items: [{ category_id: food, amount_cents: 401, tx_count: 1 }, { category_id: goods, amount_cents: 267, tx_count: 1 }],
  }
  expect(await read(page, `analytics/categories?period=month&value=${month}&type=expense`)).toMatchObject(breakdown)
  await page.getByRole("button", { name: "更多功能" }).click()
  await page.getByRole("menuitem", { name: "财务报告" }).click()
  await page.getByRole("button", { name: "年度报告", exact: true }).click()
  const report = page.getByTestId("yearly-report")
  await expect(report).toHaveAttribute("data-year", year)
  await expect(report.getByText("收支 1 笔 · 退款 1 笔")).toBeVisible()
  const monthRow = report.getByTestId("yearly-months").locator("tbody tr").nth(Number(month.slice(5)) - 1)
  await expect(monthRow.getByRole("cell")).toHaveText(["0.00", "6.68", "−6.68"])
  const expenses = report.getByRole("table", { name: "支出分类" })
  await expect(expenses.getByRole("rowheader")).toHaveText(["餐饮", "购物"])
  await expect(expenses.locator("tbody td:last-child")).toHaveText(["4.01", "2.67"])
  const annual = await read(page, `analytics/yearly?year=${year}`)
  const totals = { income_cents: 0, expense_cents: 668, balance_cents: -668, tx_count: 1, refund_count: 1 }
  expect(annual.current).toMatchObject({ year, ...totals })
  expect(annual.expense_categories).toMatchObject(breakdown)
  expect(annual.income_categories).toMatchObject({ total_cents: 0, items: [] })
  expect(annual.months).toEqual(Array.from({ length: 12 }, (_, index) => {
    const label = `${year}-${String(index + 1).padStart(2, "0")}`
    return label === month ? { label, ...totals }
      : { label, income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 }
  }))
})

test("P2 商户规则补齐历史分类，微信预检和入账一致，重导跳过，快记手选优先", async ({ page, book }) => {
  const { account, today, category } = book
  const merchant = "溪谷咖啡"
  const prior = await create(page, "transactions", {
    account_id: account, occurred_on: today, type: "expense", amount_cents: 129, remark: `${merchant} · 旧发票`,
  })
  await page.goto("/#/ledger")
  await page.getByRole("button", { name: "工具", exact: true }).click()
  await page.getByRole("menuitem", { name: "商户分类规则" }).click()
  await page.getByRole("button", { name: "新建规则" }).click()
  const editor = page.getByRole("dialog", { name: "新建规则" })
  await editor.getByLabel("关键词").fill(merchant)
  await editor.getByRole("button", { name: "精确匹配" }).click()
  // 故意选择与「咖啡」内置推断不同的分类，防止规则根本没生效也通过。
  await editor.getByRole("combobox", { name: "目标分类" }).click()
  await page.getByRole("option", { name: "教育", exact: true }).click()
  await editor.getByRole("button", { name: "保存规则" }).click()
  await expect(page.getByRole("listitem").filter({ hasText: merchant })).toContainText("支出 → 教育")
  await page.getByRole("button", { name: "预览匹配结果" }).click()
  const match = page.getByRole("checkbox", { name: `选择交易 #${prior.id}` })
  await expect(page.locator("label").filter({ has: match })).toContainText("教育")
  expect((await read(page, "transactions")).items).toMatchObject([{ id: prior.id, category_id: null }])
  await match.check()
  await page.getByRole("button", { name: "应用所选（1）" }).click()
  await page.getByRole("button", { name: "确认应用" }).click()
  await expect(page.getByText("暂无匹配的未分类交易")).toBeVisible()
  expect((await read(page, "transactions")).items).toMatchObject([{ id: prior.id, category_id: category("教育") }])
  await checkBalance(page, account, 9871)

  const csv = [
    "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号",
    `${today} 09:00:00,商户消费,${merchant},咖啡课程,支出,7.83,日用卡,支付成功,WX-RULE-01`,
  ].join("\n")
  await page.getByRole("link", { name: "返回明细" }).click()
  await page.getByRole("button", { name: "工具", exact: true }).click()
  await page.getByRole("menuitem", { name: "导入 / 导出 CSV" }).click()
  const dialog = page.getByRole("dialog")
  const upload = () => dialog.locator('input[type="file"][accept*="csv"]').setInputFiles({
    name: "wechat.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
  })
  await upload()
  await expect(dialog.getByRole("article")).toContainText("将入账")
  await expect(dialog.getByRole("article")).toContainText(`日用卡 #${account} · 教育`)
  await checkBalance(page, account, 9871)
  await dialog.getByRole("button", { name: /确认导入.*1 笔/ }).click()
  await expect(dialog.getByText(/已导入 1 笔，跳过 0 笔/)).toBeVisible()
  await dialog.getByRole("button", { name: "继续导入" }).click()
  await upload()
  await expect(dialog.getByRole("article")).toContainText("跳过 · 已有订单")
  await expect(dialog.getByRole("button", { name: /确认导入.*0 笔/ })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  const imported = ledgerRow(page, `${merchant} · 咖啡课程`)
  await expect(imported).toHaveCount(1)
  await expect(imported).toContainText("教育 · 日用卡")
  await checkBalance(page, account, 9088)

  await page.keyboard.press("n")
  const quick = page.getByRole("dialog", { name: "记一笔", exact: true })
  await quick.getByLabel("金额（元）").fill("3.17")
  const remark = `${merchant} · 文具`
  await quick.getByLabel("备注", { exact: true }).fill(remark)
  await expect(quick.getByRole("button", { name: "教育", pressed: true })).toBeVisible()
  await quick.getByRole("group", { name: "分类" }).getByRole("button", { name: "购物" }).click()
  await expect(quick.getByRole("button", { name: "购物", pressed: true })).toBeVisible()
  await quick.getByRole("button", { name: "保存", exact: true }).click()
  await expect(ledgerRow(page, remark)).toContainText("购物 · 日用卡")
  expect(await read(page, "transactions")).toMatchObject({
    total: 3, expense_cents: 1229, items: [
      { remark, amount_cents: 317, category_id: category("购物") },
      { external_ref: "WX-RULE-01", amount_cents: 783, category_id: category("教育") },
      { id: prior.id, amount_cents: 129, category_id: category("教育") },
    ],
  })
  await checkBalance(page, account, 8771)
})

test("P4 年报切换空年清除旧数据，隐藏金额禁止导出，打印仅保留年度报告并生成 PDF", async ({ page, book }, info) => {
  const { account, category, year } = book
  const reportYear = String(Number(year) - 1)
  for (const [type, name, amount, date] of [
    ["income", "工资", 20501, "01-01"], ["expense", "交通", 3527, "12-31"],
  ] as const) {
    await create(page, "transactions", {
      type, account_id: account, category_id: category(name), amount_cents: amount, occurred_on: `${reportYear}-${date}`,
    })
  }
  await page.goto(`/#/tools/yearly?year=${reportYear}`)
  const report = page.getByTestId("yearly-report")
  const rows = report.getByTestId("yearly-months").locator("tbody tr")
  const print = page.getByRole("button", { name: "导出 PDF", exact: true })
  await expect(report).toHaveAttribute("data-year", reportYear)
  await expect(report.getByText("¥169.74", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "上一年" }).click()
  await expect(report).toHaveAttribute("data-year", String(Number(reportYear) - 1))
  await expect(report.getByText("本年暂无计入统计的收支")).toBeVisible()
  await expect(report).not.toContainText(/工资|交通|205\.01|35\.27|169\.74/)
  await expect(rows.getByRole("cell")).toHaveText(Array(36).fill("0.00"))
  await page.getByRole("button", { name: "下一年" }).click()
  await expect(report).toHaveAttribute("data-year", reportYear)
  await expect(print).toBeEnabled()
  await page.getByRole("button", { name: "隐藏金额" }).click()
  await expect(print).toBeDisabled()
  await expect(report).not.toContainText(/205\.01|35\.27|169\.74/)
  await page.getByRole("button", { name: "显示金额" }).click()
  await expect(print).toBeEnabled()

  // 仅替换系统打印对话框。另用 Chromium 的打印引擎输出当前页面，保留产物供排版复核。
  const calls = await page.evaluateHandle(() => {
    const printed: string[] = []
    window.print = () => { printed.push(document.querySelector<HTMLElement>('[data-testid="yearly-report"]')?.dataset.year ?? "") }
    return printed
  })
  await print.click()
  expect(await calls.jsonValue()).toEqual([reportYear])
  await page.emulateMedia({ media: "print" })
  await expect(page.getByRole("navigation")).toHaveCount(0)
  await expect(print).toBeHidden()
  await expect(report.getByRole("heading", { name: `${reportYear} 年度报告` })).toBeVisible()
  await expect(rows).toHaveCount(12)
  await expect(rows.first().getByRole("cell")).toHaveText(["205.01", "0.00", "205.01"])
  await expect(rows.last().getByRole("cell")).toHaveText(["0.00", "35.27", "−35.27"])
  await expect(report.getByRole("table", { name: "支出分类" }).getByRole("rowheader", { name: "交通" })).toBeVisible()
  await expect(report.getByRole("table", { name: "收入分类" }).getByRole("rowheader", { name: "工资" })).toBeVisible()
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
  await info.attach(`年度报告-${reportYear}.pdf`, { body: pdf, contentType: "application/pdf" })
  const raw = pdf.toString("latin1")
  expect(raw).toMatch(/^%PDF-/)
  expect(raw).toMatch(/\/Type\s*\/Page\b/)
  expect(raw.match(/\/Type\s*\/Page\b/g), "当前两笔交易的年报和脚注应在同一页").toHaveLength(1)
  expect(raw).toContain("/Contents")
  expect(raw).toMatch(/%%EOF\s*$/)
})
