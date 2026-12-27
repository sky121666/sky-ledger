import { expect, test } from "@playwright/test"
import { fileURLToPath } from "node:url"

const dist = fileURLToPath(new URL("../../client/dist", import.meta.url))

function yearlyAnalytics(expenses: number, incomes: number) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const income_cents = incomes ? 1_700_000 + i * 12_345 : 0
    const expense_cents = 650_000 + i * 2_001
    return {
      label: `2026-${String(i + 1).padStart(2, "0")}`,
      income_cents,
      expense_cents,
      balance_cents: income_cents - expense_cents,
    }
  })
  const totals = months.reduce(
    (sum, m) => ({
      income_cents: sum.income_cents + m.income_cents,
      expense_cents: sum.expense_cents + m.expense_cents,
      balance_cents: sum.balance_cents + m.balance_cents,
    }),
    { income_cents: 0, expense_cents: 0, balance_cents: 0 },
  )
  function group(kind: string, count: number, total_cents: number) {
    const items = Array.from({ length: count }, (_, i) => ({
      category_id: i + (kind === "收入" ? 1000 : 1),
      icon: "circle",
      tx_count: 1,
      percent: count ? 100 / count : 0,
      name: kind + String(i + 1).padStart(3, "0"),
      amount_cents: count ? Math.floor(total_cents / count) + (i < total_cents % count ? 1 : 0) : 0,
    }))
    return { total_cents, items }
  }
  const overview = {
    period: "year",
    value: "2026",
    ...totals,
    prev_income_cents: 0,
    prev_expense_cents: 0,
    tx_count: 480,
    savings_rate_bps: totals.income_cents > 0
      ? Math.round((totals.balance_cents / totals.income_cents) * 10000)
      : 0,
  }
  return {
    overview,
    trend: { items: months },
    expense: group("支出", expenses, totals.expense_cents),
    income: group("收入", incomes, totals.income_cents),
  }
}

test.use({ viewport: { width: 412, height: 842 }, isMobile: true, hasTouch: true })

for (const [expenses, incomes] of [[8, 2], [8, 0]]) {
  test(`年度统计聚合渲染 12 个月趋势、${expenses} 项支出与 ${incomes} 项收入`, async ({ page }) => {
    const data = yearlyAnalytics(expenses, incomes)
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url())
      const { pathname, searchParams } = url
      if (pathname === "/") return route.fulfill({ path: dist + "/index.html" })
      if (/^\/assets\/[\w.-]+\.(js|css)$/.test(pathname)) return route.fulfill({ path: dist + pathname })
      if (pathname === "/api/v1/auth/status") {
        return route.fulfill({
          json: {
            initialized: true,
            authenticated: true,
            user: { id: 1, username: "test", display_name: "测试" },
          },
        })
      }
      if (pathname === "/api/v1/auth/preferences") {
        return route.fulfill({
          json: {
            theme: "stone",
            accent: "emerald",
            color_mode: "light",
            brand_mode: "both",
            brand_title: "sky账本",
            brand_icon: "bento",
            nav_mode: "top",
            hide_amounts: false,
            bento_widgets: [],
          },
        })
      }
      if (pathname === "/api/v1/analytics/overview") return route.fulfill({ json: data.overview })
      if (pathname === "/api/v1/analytics/trend") return route.fulfill({ json: data.trend })
      if (pathname === "/api/v1/analytics/categories") {
        return route.fulfill({ json: searchParams.get("type") === "income" ? data.income : data.expense })
      }
      if (pathname.startsWith("/api/v1/")) return route.fulfill({ json: { items: [] } })
      return route.abort()
    })

    await page.goto("https://ledger.test/#/tools/yearly?year=2026")
    await expect(page).toHaveURL("https://ledger.test/#/analytics?period=year")
    const main = page.getByRole("main")
    await expect(main.getByRole("heading", { name: "统计", exact: true })).toBeVisible()
    await expect(main.getByText("480 笔", { exact: true })).toBeVisible()
    await expect(main.getByText(incomes ? "¥132,827.04" : "−¥79,320.66", { exact: true }).first()).toBeVisible()
    await expect(main.getByText("支出001", { exact: true })).toBeVisible()

    await main.getByRole("button", { name: "收入", exact: true }).last().tap()
    if (incomes) {
      await expect(main.getByText("收入001", { exact: true })).toBeVisible()
    } else {
      await expect(main.getByText("收入001", { exact: true })).toHaveCount(0)
    }
  })
}
