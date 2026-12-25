import { expect, test } from "@playwright/test"
import { fileURLToPath } from "node:url"

const dist = fileURLToPath(new URL("../../client/dist", import.meta.url))
const zero = { income_cents: 0, expense_cents: 0, balance_cents: 0, tx_count: 0, refund_count: 0 }

function yearlyReport(expenses: number, incomes: number) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const income_cents = incomes ? 1_700_000 + i * 12_345 : 0
    const expense_cents = 650_000 + i * 2_001
    return {
      label: `2026-${String(i + 1).padStart(2, "0")}`, tx_count: 40, refund_count: 0,
      income_cents, expense_cents, balance_cents: income_cents - expense_cents,
    }
  })
  const current = months.reduce((sum, m) => ({
    ...sum, tx_count: sum.tx_count + m.tx_count, income_cents: sum.income_cents + m.income_cents,
    expense_cents: sum.expense_cents + m.expense_cents, balance_cents: sum.balance_cents + m.balance_cents,
  }), { ...zero, year: "2026" })
  function group(kind: string, count: number, total_cents: number) {
    const items = Array.from({ length: count }, (_, i) => ({
      category_id: i + (kind === "收入" ? 1000 : 1), icon: "circle", tx_count: 1, percent: 100 / count,
      name: kind + String(i + 1).padStart(3, "0") + (count > 8 && i % 4 === 0 ? "明细名称很长用于分页测试验证跨行时保持完整" : ""),
      amount_cents: Math.floor(total_cents / count) + (i < total_cents % count ? 1 : 0),
    }))
    return { total_cents, items }
  }
  return {
    current, previous: { ...zero, year: "2025" }, months,
    expense_categories: group("支出", expenses, current.expense_cents),
    income_categories: group("收入", incomes, current.income_cents),
  }
}

test.use({ viewport: { width: 412, height: 842 }, isMobile: true, hasTouch: true })

for (const [expenses, incomes] of [[8, 2], [8, 0], [100, 2], [8, 100]]) {
  test(`A4 年报保留 12 个月、${expenses} 行支出、${incomes} 行收入及统计说明`, async ({ page }, info) => {
    const report = yearlyReport(expenses, incomes)
    // 离线加载实际构建产物，让 Chromium 按纸张尺寸排版，不用屏幕高度推断页数。
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === "/") return route.fulfill({ path: dist + "/index.html" })
      if (/^\/assets\/[\w.-]+\.(js|css)$/.test(pathname)) return route.fulfill({ path: dist + pathname })
      if (pathname === "/api/v1/auth/status") return route.fulfill({ json: {
        initialized: true, authenticated: true, user: { id: 1, username: "test", display_name: "测试" },
      } })
      if (pathname === "/api/v1/auth/preferences") return route.fulfill({ json: {
        theme: "stone", accent: "emerald", color_mode: "light", brand_mode: "both", brand_title: "sky账本",
        brand_icon: "bento", nav_mode: "top", hide_amounts: false, bento_widgets: [],
      } })
      if (pathname === "/api/v1/analytics/yearly") return route.fulfill({ json: report })
      if (pathname.startsWith("/api/v1/")) return route.fulfill({ json: { items: [] } })
      return route.abort()
    })
    await page.goto("https://ledger.test/#/tools/yearly?year=2026")
    const article = page.getByTestId("yearly-report")
    const note = article.getByText(/仅统计已同步的收支.*各类正金额合计计算。/).filter({ visible: true })
    await expect(article.getByRole("heading", { name: "2026 年收支" })).toBeVisible()
    await expect(note).toHaveCount(1)
    await page.emulateMedia({ media: "print" })
    await expect(article.getByRole("heading", { name: "2026 年度报告" })).toBeVisible()
    await expect(article.locator("dt", { hasText: "净额" }).locator("+ dd"))
      .toHaveText(incomes ? "¥132,827.04" : "−¥79,320.66")
    await expect(article.getByTestId("yearly-months").getByRole("rowheader")).toHaveCount(12)
    await expect(article.getByRole("table", { name: "支出分类" }).getByRole("rowheader"))
      .toHaveText(report.expense_categories.items.map(row => row.name))
    const income = article.getByRole("table", { name: "收入分类" })
    if (incomes) await expect(income.getByRole("rowheader")).toHaveText(report.income_categories.items.map(row => row.name))
    else await expect(article.getByText("没有非零分类")).toBeVisible()
    await expect(note).toHaveCount(1)
    const pdf = await page.pdf({ format: "A4", preferCSSPageSize: true, printBackground: true })
    await info.attach(`yearly-${expenses}-${incomes}.pdf`, { body: pdf, contentType: "application/pdf" })
    const pages = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length
    if (expenses + incomes <= 10) expect(pages, "统计说明应与常规年报同页").toBe(1)
    else expect(pages, "长表允许跨页，不能压缩在一页内").toBeGreaterThan(1)
    if (incomes) expect(await income.getByRole("row").last().innerText()).toContain("仅统计已同步的收支")
  })
}
