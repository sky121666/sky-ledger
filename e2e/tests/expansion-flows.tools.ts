import { expect, type Locator, type Page } from "@playwright/test"
import { create, put, read, test } from "./expansion-flows.fixture"

// 独立于运行时动态目录。漏打包任何一个模块，仍应枚举并明确报出缺失的入口。
const sample = "周末采购明细"
const entries: [string, string, (main: Locator) => Locator][] = [
  ["ask", "智能查账", (m) => m.getByLabel("查账问题")],
  ["cards", "信用卡账单", (m) => m.getByRole("button", { name: "账单设置" })],
  ["bank", "银行账单与对账", (m) => m.getByRole("combobox", { name: "对账账户" }).filter({ hasText: "日用卡" })],
  ["cashflow", "资金流向", (m) => m.getByRole("region", { name: "资金去向" }).getByRole("button", { name: /购物/ })],
  ["calendar", "收支日历", (m) => m.locator('button[aria-current="date"]')],
  ["networth", "净值走势", (m) => m.getByText("净资产较期初")],
  ["tags", "标签统计", (m) => m.getByRole("link", { name: /#周末/ })],
  ["report", "月度报告", (m) => m.getByText(/1 笔交易 · 0 笔退款/)],
  ["forecast", "现金流预测", (m) => m.locator("section").filter({ hasText: "本月现金流预测" }).getByText(/预计月底可用余额/)],
  ["yearly", "年度报告", (m) => m.getByRole("table", { name: "支出分类" }).getByRole("cell", { name: "12.34" })],
  ["goals", "储蓄目标", (m) => m.getByRole("button", { name: "新建目标" })],
  ["subscriptions", "订阅管理", (m) => m.getByRole("button", { name: "添加订阅" })],
  ["rollover", "预算结转", (m) => m.getByRole("checkbox", { name: "结转月度总预算" })],
  ["installments", "分期计划", (m) => m.locator("header").getByRole("button", { name: "新增分期" })],
  ["lendings", "往来借条", (m) => m.locator("header").getByRole("button", { name: "新增借贷" })],
  ["templates", "记账模板", (m) => m.getByRole("button", { name: "新建模板" })],
  ["recurring", "周期记账", (m) => m.getByRole("button", { name: "新建周期" })],
  ["shopping", "小票商品识别", (m) => m.getByRole("combobox", { name: "付款账户" }).filter({ hasText: "日用卡" })],
  ["files", "交易附件", (m) => m.getByRole("button").filter({ hasText: sample })],
  ["rules", "商户分类规则", (m) => m.getByRole("button", { name: "新建规则" })],
  ["splits", "一笔多分类", (m) => m.getByText(sample)],
  ["sharing", "报销与 AA 分摊", (m) => m.getByRole("button").filter({ hasText: sample })],
  ["history", "修改历史", (m) => m.getByRole("button").filter({ hasText: sample })],
  ["trash", "回收站", (m) => m.getByText("回收站为空", { exact: true })],
  ["fx", "外币与汇率", (m) => m.getByRole("button", { name: "添加汇率" })],
  ["portfolio", "投资持仓", (m) => m.getByRole("textbox", { name: "标的代码或名称" })],
  ["books", "账本与成员", (m) => m.getByRole("textbox", { name: "账本名称" })],
  ["devices", "登录设备", (m) => m.getByRole("list", { name: "登录会话" }).getByText("当前设备")],
  ["remote", "远程备份", (m) => m.getByRole("alert").filter({ hasText: "当前连接未使用 HTTPS" })],
]

const pageTitles: Record<string, string> = {
  bank: "银行对账中心", sharing: "报销、垫付与 AA 分摊", books: "账本与家庭", remote: "远端备份",
}

async function checkWidth(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const measure = () => page.getByRole("main").evaluate((main) => {
    const root = document.documentElement
    const box = main.getBoundingClientRect()
    // 允许表格在自己的容器里横向滚动，不能把整页撑宽或让正文越出视口。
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

  test("从顶栏打开全部 29 个入口，搜索 PDF 只保留年度报告", async ({ page, book }) => {
    await page.goto("/#/ledger")
    await page.getByRole("button", { name: "更多" }).tap()
    await page.getByRole("dialog", { name: "更多" }).getByRole("link", { name: /功能中心/ }).tap()
    const main = page.getByRole("main")
    const links = main.getByRole("link")
    await expect(main.getByRole("heading", { name: "功能中心" })).toBeVisible()
    await expect(links).toHaveCount(29)
    expect(await links.evaluateAll((els) => els.map((el) => el.getAttribute("href")).sort())).toEqual(
      entries.map(([key]) => `#/tools/${key}`).sort(),
    )
    await checkWidth(page)
    const search = main.getByRole("searchbox", { name: "搜索功能" })
    await search.fill("PDF")
    await expect(links).toHaveCount(1)
    await expect(links).toHaveAccessibleName("年度报告")
    await search.press("Enter")
    await expect(main.getByTestId("yearly-report")).toHaveAttribute("data-year", book.year)
    await expect(main.getByText("本年暂无计入统计的收支")).toBeVisible()
  })

  for (const [key, name, ready] of entries) {
    test(`${name}能触达并返回，无整页横向溢出`, async ({ page, book }) => {
      if (["history", "files", "splits", "sharing", "report", "yearly", "cashflow", "calendar", "networth", "tags"].includes(key)) {
        await create(page, "transactions", {
          type: "expense", amount_cents: 1234, occurred_on: book.today, account_id: book.account,
          category_id: book.category("购物"), remark: sample, tags: ["周末"],
        })
      }
      if (key === "cards") {
        await create(page, "accounts", { name: "旅行信用卡", type: "credit", initial_balance_cents: 10001, credit_limit_cents: 30000 })
      }
      if (key === "rollover") {
        const { month } = await read(page, "budgets/plans/rollover")
        await put(page, "budgets/monthly", { month, limit_cents: 2000 })
      }
      await page.goto("/#/tools")
      const main = page.getByRole("main")
      const link = main.getByRole("link", { name, exact: true })
      await expect(link).toHaveAttribute("href", `#/tools/${key}`)
      await link.tap()
      await expect(page).toHaveURL(`/#/tools/${key}`)
      await expect(main.getByRole("heading", { name: pageTitles[key] ?? name, level: 1, exact: true })).toBeVisible()
      const content = ready(main)
      await expect(content).toBeVisible()
      await expect(content).toBeEnabled()
      if (key === "remote") {
        // 临时服务使用 HTTP，凭据表单必须保持关闭。
        await expect(main.locator('input[type="password"]')).toHaveCount(0)
        await expect(main.getByRole("button", { name: "保存连接" })).toHaveCount(0)
      } else {
        await expect(main.getByRole("alert")).toHaveCount(0)
      }
      await checkWidth(page)
      await main.getByRole("navigation", { name: "功能导航" }).getByRole("link", { name: "功能中心" }).tap()
      await expect(page).toHaveURL("/#/tools")
      await expect(link).toBeVisible()
    })
  }
})
