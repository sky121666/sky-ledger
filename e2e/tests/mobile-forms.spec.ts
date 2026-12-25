import { expect, test } from "@playwright/test"
import { fileURLToPath } from "node:url"

// 只测构建产物的触摸布局。固定审计样本，不连接账本服务器或创建数据库。
const dist = fileURLToPath(new URL("../../client/dist", import.meta.url))
const expense = {
  id: 470, type: "expense", occurred_on: "2026-12-21", amount_cents: 4380, refunded_cents: 0,
  account_id: 1, account_name: "微信零钱", remark: "冰美式拿铁", updated_at: "2026-12-21T11:00:00Z",
}
const detail = { transaction: expense, basis_cents: 4380, other_refunded_cents: 0, self_cents: 4380, plan: null }
const user = { id: 1, username: "test", display_name: "测试", created_at: "2026-12-21" }

test.use({ viewport: { width: 412, height: 842 }, isMobile: true, hasTouch: true })

test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === "/") return route.fulfill({ path: dist + "/index.html" })
    if (/^\/assets\/[\w.-]+\.(js|css)$/.test(pathname)) return route.fulfill({ path: dist + pathname })
    if (pathname === "/api/v1/auth/status") return route.fulfill({ json: { initialized: true, authenticated: true, user } })
    if (pathname === "/api/v1/auth/preferences") return route.fulfill({ json: {
      theme: "stone", color_mode: "system", accent: "emerald", brand_mode: "both", brand_title: "sky账本",
      brand_icon: "bento", nav_mode: "top", hide_amounts: false, bento_widgets: [],
    } })
    if (pathname === "/api/v1/transactions/470/sharing") return route.fulfill({ json: detail })
    if (pathname.startsWith("/api/v1/")) return route.fulfill({ json: { items: [] } })
    return route.abort()
  })
  await page.goto("https://ledger.test/#/tools/sharing?tx=470")
  await page.getByRole("button", { name: "AA 均分" }).tap()
  await page.getByLabel("付款方 1", { exact: true }).fill("Alex")
})

test("AA 输入后无需滚动，保存按钮完整露出且首次点中心提交分摊", async ({ page }) => {
  const save = page.getByRole("button", { name: "保存计划" })
  const dock = page.getByRole("navigation", { name: "主导航" })
  await expect(dock.getByText("统计")).toBeVisible()
  // Locator.tap 会自动滚动，先检查按钮边界和中心的真实命中区域。
  const box = (await save.boundingBox())!
  const total = (await page.getByText("本人承担 ¥21.90").boundingBox())!
  const dockTop = (await dock.boundingBox())!.y
  expect(box.y + box.height).toBeLessThan(dockTop)
  expect(total.y + total.height).toBeLessThan(dockTop)
  const submitted = page.waitForRequest(r => r.method() === "PUT" && r.url().endsWith("/transactions/470/sharing"))
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  expect((await submitted).postDataJSON()).toMatchObject({ mode: "equal", participants: [{ name: "Alex", amount_cents: 0 }] })
  await expect(page.getByRole("menu")).toHaveCount(0)
})

test("滚动后明暗主题顶栏均完全遮住底下内容，底栏收起为迷你栏且回顶后居中展开", async ({ page }) => {
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.getByRole("button", { name: "添加付款方" }).tap()
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const nav = page.getByRole("navigation", { name: "主导航" })
  await expect(nav).toHaveAttribute("data-folded", "true")
  const backTop = page.getByRole("button", { name: "返回顶部" })
  await expect(backTop).toBeVisible()
  const save = page.getByRole("button", { name: "保存计划" })
  expect(await save.evaluate(el => {
    const box = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator("html")).toHaveAttribute("data-dark", String(colorScheme === "dark"))
    const opaque = await page.locator(".sky-header-wrap").evaluate(el =>
      [getComputedStyle(el), getComputedStyle(el, "::before")].some(style =>
        style.backgroundColor.startsWith("rgb(") && style.opacity === "1"))
    expect(opaque).toBe(true)
  }
  await backTop.tap()
  await expect(nav).not.toHaveAttribute("data-folded")
  await expect(nav.getByText("统计")).toBeVisible()
  const box = (await nav.boundingBox())!
  expect(Math.abs(box.x - (412 - box.x - box.width))).toBeLessThanOrEqual(2)
})
