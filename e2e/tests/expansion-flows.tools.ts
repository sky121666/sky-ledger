import { expect, type Locator, type Page } from "@playwright/test"
import { create, test } from "./expansion-flows.fixture"

// 独立于运行时动态目录。漏打包任何一个模块，仍应枚举并明确报出缺失的入口。
const sample = "周末采购明细"
const hiddenInCatalog = new Set(["liabilities", "splits", "shopping", "books", "devices", "remote", "notifications"])
const entries: [string, string, (main: Locator) => Locator, [string, (main: Locator) => Locator]?][] = [
  ["ask", "智能查账", (m) => m.getByLabel("查账问题")],
  ["bank", "导入账单", (m) => m.getByRole("combobox", { name: "对账账户" }).filter({ hasText: "日用卡" })],
  ["report", "月度报告", (m) => m.getByText(/1 笔交易 · 0 笔退款/)],
  ["templates", "记账模板", (m) => m.getByRole("button", { name: "新建模板" })],
  [
    "recurring", "周期与订阅",
    (m) => m.getByRole("button", { name: "新建周期" }),
    ["订阅管理", (m) => m.getByRole("button", { name: "添加订阅" })],
  ],
  ["shopping", "小票商品识别", (m) => m.getByRole("combobox", { name: "付款账户" }).filter({ hasText: "日用卡" })],
  ["webhooks", "快捷指令 Webhook", (m) => m.getByRole("button", { name: "生成 Token" })],
  ["cards", "信用卡账单", (m) => m.getByRole("button", { name: "账单设置" })],
  [
    "liabilities", "分期借贷",
    (m) => m.locator("header").getByRole("button", { name: "新增分期" }),
    ["往来借条", (m) => m.locator("header").getByRole("button", { name: "新增借贷" })],
  ],
  ["sharing", "报销与 AA 分摊", (m) => m.getByRole("button").filter({ hasText: sample })],
  ["goals", "储蓄目标", (m) => m.getByRole("button", { name: "新建目标" })],
  ["portfolio", "投资持仓", (m) => m.getByRole("button", { name: "记录交易" })],
  ["fx", "外币与汇率", (m) => m.getByRole("button", { name: "添加汇率" })],
  ["catalog", "分类与标签", (m) => m.getByRole("button", { name: "新增", exact: true })],
  ["rules", "商户分类规则", (m) => m.getByRole("button", { name: "新建规则" })],
  ["splits", "一笔多分类", (m) => m.getByText(sample)],
  [
    "history", "历史与回收",
    (m) => m.getByText("回收站为空", { exact: true }),
    ["修改历史", (m) => m.getByRole("button").filter({ hasText: sample })],
  ],
  ["books", "账本与成员", (m) => m.getByRole("textbox", { name: "账本名称" })],
  ["devices", "登录设备", (m) => m.getByRole("list", { name: "登录会话" }).getByText("当前设备")],
  ["remote", "远程备份", (m) => m.getByRole("alert").filter({ hasText: "当前连接未使用 HTTPS" })],
  ["notifications", "消息通知", (m) => m.getByRole("combobox", { name: "添加通知渠道" })],
]

const pageTitles: Record<string, string> = {
  books: "账本与家庭",
}

async function checkWidth(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const measure = () => page.getByRole("main").evaluate((main) => {
    const root = document.documentElement
    const box = main.getBoundingClientRect()
    return {
      viewport: root.clientWidth,
      overflow: Math.max(0, root.scrollWidth - root.clientWidth, document.body.scrollWidth - root.clientWidth),
      clipped: box.left < -1 || box.right > root.clientWidth + 1 || box.left + main.scrollWidth > root.clientWidth + 1,
    }
  })
  let latest: Awaited<ReturnType<typeof measure>> | undefined
  try {
    await expect.poll(async () => {
      latest = await measure()
      return latest
    }, { message: `${page.url()} 的窄屏布局` }).toEqual({ viewport: 360, overflow: 0, clipped: false })
  } finally {
    await test.info().attach("mobile-layout", {
      contentType: "application/json",
      body: JSON.stringify({ route: new URL(page.url()).hash, ...latest }),
    })
  }
}

test.describe("360px 功能中心", () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })

  test("从顶栏打开功能中心（14 项网格入口），搜索直达月报与借条页签", async ({ page, book }) => {
    void book
    await page.goto("/#/ledger")
    await page.getByRole("button", { name: "更多" }).tap()
    await page.getByRole("dialog", { name: "更多" }).getByRole("link", { name: /功能中心/ }).tap()
    const main = page.getByRole("main")
    const pinnedLinks = main.getByRole("region", { name: "常用功能" }).getByRole("link")
    const links = main.locator("[data-tool-catalog]").getByRole("link")
    const visibleEntries = entries.filter(([key]) => !hiddenInCatalog.has(key))
    await expect(main.getByRole("heading", { name: "功能中心" })).toBeVisible()
    await expect(pinnedLinks).toHaveCount(4)
    expect(await pinnedLinks.evaluateAll((els) => els.map((el) => el.getAttribute("href")))).toEqual([
      "#/tools/ask", "#/tools/cards", "#/tools/bank", "#/tools/report",
    ])
    await expect(links).toHaveCount(14)
    expect(await links.evaluateAll((els) => els.map((el) => el.getAttribute("href")).sort())).toEqual(
      visibleEntries.map(([key]) => `#/tools/${key}`).sort(),
    )
    await checkWidth(page)
    const search = main.getByRole("searchbox", { name: "搜索功能" })
    await search.fill("月报")
    const searchLinks = main.getByRole("link")
    await expect(searchLinks).toHaveCount(1)
    await expect(searchLinks).toHaveAccessibleName("月度报告")
    await search.press("Enter")
    await expect(page).toHaveURL("/#/tools/report")
    await expect(main.getByRole("heading", { name: "月度报告", level: 1, exact: true })).toBeVisible()
    await expect(main.getByRole("link", { name: "年度统计" })).toHaveAttribute("href", "#/analytics?period=year")

    await page.goto("/#/tools")
    await search.fill("借条")
    await expect(searchLinks).toHaveCount(1)
    await expect(searchLinks).toHaveAccessibleName("分期借贷")
    await search.press("Enter")
    await expect(page).toHaveURL("/#/liabilities?tab=lendings")
    await expect(main.getByRole("heading", { name: "分期借贷", level: 1, exact: true })).toBeVisible()
  })

  for (const [key, name, ready, secondary] of entries) {
    test(`${name}能触达并返回，无整页横向溢出`, async ({ page, book }) => {
      if (["history", "splits", "sharing", "report"].includes(key)) {
        await create(page, "transactions", {
          type: "expense", amount_cents: 1234, occurred_on: book.today, account_id: book.account,
          category_id: book.category("购物"), remark: sample, tags: ["周末"],
        })
      }
      if (key === "cards") {
        await create(page, "accounts", { name: "旅行信用卡", type: "credit", initial_balance_cents: 10001, credit_limit_cents: 30000 })
      }
      await page.goto("/#/tools")
      const main = page.getByRole("main")
      const hidden = hiddenInCatalog.has(key)
      const expectedUrl = key === "liabilities" ? "/#/liabilities" : `/#/tools/${key}`
      let link: Locator
      if (hidden) {
        await main.getByRole("searchbox", { name: "搜索功能" }).fill(key === "liabilities" ? "分期" : name)
        link = main.getByRole("link", { name, exact: true })
      } else {
        link = main.locator("[data-tool-catalog]").getByRole("link", { name, exact: true })
      }
      await expect(link).toHaveAttribute("href", `#${expectedUrl.slice(2)}`)
      await link.tap()
      await expect(page).toHaveURL(expectedUrl)
      await expect(main.getByRole("heading", { name: pageTitles[key] ?? name, level: 1, exact: true })).toBeVisible()
      const content = ready(main)
      await expect(content).toBeVisible()
      await expect(content).toBeEnabled()
      if (key === "remote") {
        await expect(main.locator('input[type="password"]')).toHaveCount(0)
        await expect(main.getByRole("button", { name: "保存连接" })).toHaveCount(0)
      } else {
        await expect(main.getByRole("alert")).toHaveCount(0)
      }
      await checkWidth(page)
      if (secondary) {
        const [tabName, secondaryReady] = secondary
        await main.getByRole("button", { name: tabName, exact: true }).tap()
        await expect(secondaryReady(main)).toBeVisible()
        await checkWidth(page)
      }
      if (key !== "liabilities") {
        await main.getByRole("navigation", { name: "功能导航" }).getByRole("link", { name: "功能中心" }).tap()
        await expect(page).toHaveURL("/#/tools")
        await expect(main.locator("[data-tool-catalog]")).toBeVisible()
      }
    })
  }
})
