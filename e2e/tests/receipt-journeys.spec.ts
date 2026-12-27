import { expect, type Locator, type Page } from "@playwright/test"
import { startLedger, test as base, todayLocalISO } from "./ledgerServer"

const test = base.extend({
  baseURL: async ({ serverDir }, use) => {
    const server = await startLedger(serverDir)
    try {
      await use(server.baseUrl)
    } finally {
      await server.stop()
    }
  },
})

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test.beforeEach(async ({ page }) => {
  const init = await page.request.post("/api/v1/auth/init", { data: { username: "Sky", password: "Secret12345" } })
  expect(init.status()).toBe(201)
})

async function create(page: Page, resource: "accounts" | "transactions", data: object) {
  const response = await page.request.post(`/api/v1/${resource}`, { data })
  expect(response.status()).toBe(201)
  return response.json()
}

async function list(page: Page, resource: "accounts" | "transactions") {
  const response = await page.request.get(`/api/v1/${resource}`)
  expect(response.status()).toBe(200)
  return response.json()
}

const bank = { type: "bank", name: "通勤卡", initial_balance_cents: 10000 }

async function openQuickEntry(page: Page) {
  await page.goto("/#/ledger")
  await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "记一笔" }).click()
  return page.getByRole("dialog", { name: "记一笔" })
}

// 点击定位器会自动滚动。先从布局和命中测试确认当前就能操作，再按屏幕坐标触摸。
async function checkControl(control: Locator, tap = false) {
  await expect.poll(() => control.evaluate(async (el) => {
    const before = el.getBoundingClientRect()
    await new Promise(requestAnimationFrame)
    const { top, bottom, left, right } = el.getBoundingClientRect()
    const { height, width, offsetTop, offsetLeft } = window.visualViewport!
    const x = (left + right) / 2
    const y = (top + bottom) / 2
    const points = [[x, y], [x, top + 2], [x, bottom - 2], [left + 2, y], [right - 2, y]]
    return {
      stable: before.top === top && before.bottom === bottom,
      inView: top >= offsetTop && bottom <= offsetTop + height && left >= offsetLeft && right <= offsetLeft + width,
      reachable: points.every(([px, py]) => el.contains(document.elementFromPoint(px, py))),
    }
  }), { message: String(control) }).toEqual({ stable: true, inView: true, reachable: true })
  if (tap) {
    const { x, y, width, height } = (await control.boundingBox())!
    await control.page().touchscreen.tap(x + width / 2, y + height / 2)
  }
}

test("窄屏展开即能点备注，输入法弹起后保存完整可点且只入账一次", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 704 })
  const account = await create(page, "accounts", bank)
  const form = await openQuickEntry(page)
  const remark = form.getByLabel("备注", { exact: true })
  const save = form.getByRole("button", { name: "保存", exact: true })
  const labels = form.getByRole("group", { name: "分类" }).getByRole("button").getByText(/\S/)
  await expect(labels).toHaveCount(8)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  // 用实际排版的文字范围检查两行分类，同时排除字底被自身或滚动容器裁掉。
  await expect.poll(() => labels.evaluateAll((nodes) => nodes.flatMap((label) => {
    const range = document.createRange()
    range.selectNodeContents(label)
    const text = range.getBoundingClientRect()
    const box = label.getBoundingClientRect()
    const hit = document.elementFromPoint(text.left + text.width / 2, text.bottom - 1)
    if (text.height > 0 && text.bottom <= box.bottom + 0.5 && label.contains(hit)) return []
    return [{ name: label.textContent, textBottom: text.bottom, boxBottom: box.bottom }]
  }))).toEqual([])

  const keypad = form.getByRole("group", { name: "数字键盘" })
  await expect(form.getByLabel("金额（元）")).toHaveAttribute("inputmode", "none")
  for (const key of ["1", "8", ".", "5", "0"]) {
    await keypad.getByRole("button", { name: key, exact: true }).tap()
  }
  await expect(form.getByLabel("金额（元）")).toHaveValue("18.50")
  await keypad.getByRole("button", { name: "收起键盘", exact: true }).tap()
  await checkControl(form.getByRole("button", { name: /更多设置/, expanded: false }), true)
  await expect(remark).toBeVisible()
  await checkControl(save)
  await checkControl(remark, true)
  await expect(remark).toBeFocused()

  // 模拟输入法只压缩可见区域，布局视口仍为 704px，保留真实的弹窗布局与滚动行为。
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Object.defineProperty(viewport, "height", { configurable: true, value: 300 })
    viewport.dispatchEvent(new Event("resize"))
  })
  await checkControl(remark)
  await page.keyboard.insertText("窄屏早餐")
  await expect(remark).toHaveValue("窄屏早餐")
  let submissions = 0
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/transactions") submissions++
  })
  await checkControl(save, true)
  await expect(form).toBeHidden()
  await expect(page.getByText("窄屏早餐", { exact: true })).toBeVisible()
  expect(await list(page, "transactions")).toMatchObject({
    total: 1, items: [{ type: "expense", account_id: account.id, amount_cents: 1850, remark: "窄屏早餐" }],
  })
  expect(await list(page, "accounts")).toMatchObject({ items: [{ id: account.id, balance_cents: 8150 }] })
  expect(submissions).toBe(1)
})

test("B1 保存并继续重置日期和标签，改上笔金额后保留下一笔草稿", async ({ page }) => {
  await create(page, "accounts", { ...bank, name: "备用卡" })
  const account = await create(page, "accounts", bank)
  const today = todayLocalISO()
  const yesterday = new Date(today)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  const form = await openQuickEntry(page)
  const amount = form.getByLabel("金额（元）")
  const remark = form.getByLabel("备注", { exact: true })
  const details = form.getByRole("button", { name: /更多设置/, expanded: false })
  const selectedTag = form.getByRole("button", { name: "#早班", pressed: true })
  await amount.fill("18.50")
  await form.getByRole("button", { name: bank.name }).click()
  await details.click()
  await form.getByRole("button", { name: "昨天" }).click()
  await remark.fill("咖啡")
  await form.getByLabel("标签", { exact: true }).fill("早班,")
  await expect(selectedTag).toBeVisible()
  await form.getByRole("button", { name: "保存并继续" }).click()

  const receipt = form.getByRole("status").filter({ hasText: "已记录" })
  await expect(receipt).toContainText("¥18.50")
  await expect(receipt).toContainText("已同步 · 通勤卡")
  await expect(amount).toHaveValue("")
  await expect(form.getByRole("button", { name: bank.name, pressed: true })).toBeVisible()
  await details.click()
  await expect(form.getByRole("button", { name: "今天", pressed: true })).toBeVisible()
  await expect(remark).toHaveValue("")
  await expect(selectedTag).toHaveCount(0)
  const first = { account_id: account.id, occurred_on: yesterday.toISOString().slice(0, 10), tags: ["早班"], remark: "咖啡" }
  const saved = await list(page, "transactions")
  expect(saved).toMatchObject({ total: 1, items: [{ ...first, amount_cents: 1850 }] })

  await amount.fill("3.00")
  await remark.fill("地铁")
  await receipt.getByRole("button", { name: "改这笔" }).click()
  const editor = page.getByRole("dialog", { name: "编辑交易" })
  await expect(editor.getByLabel("金额（元）")).toHaveValue("18.50")
  await editor.getByLabel("金额（元）").fill("16.50")
  await editor.getByRole("button", { name: "保存", exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(receipt).toContainText("¥16.50")
  await expect(amount).toHaveValue("3.00")
  await expect(remark).toHaveValue("地铁")
  await form.getByRole("button", { name: "保存", exact: true }).click()
  await expect(form).toBeHidden()
  await expect(page.getByText("地铁", { exact: true })).toBeVisible()
  const ledger = await list(page, "transactions")
  expect(ledger.total).toBe(2)
  expect(ledger.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...first, id: saved.items[0].id, amount_cents: 1650 }),
    expect.objectContaining({ account_id: account.id, amount_cents: 300, occurred_on: today, tags: [], remark: "地铁" }),
  ]))
})

test("手机保存回执显示金额和付款账户，撤销仅回滚刚记的一笔", async ({ page }) => {
  const account = await create(page, "accounts", bank)
  const earlier = await create(page, "transactions", {
    type: "expense", account_id: account.id, occurred_on: todayLocalISO(), amount_cents: 300, remark: "公交",
  })
  const form = await openQuickEntry(page)
  await form.getByLabel("金额（元）").fill("18.50")
  await form.getByRole("button", { name: "保存", exact: true }).click()
  const receipt = page.getByRole("status").filter({ hasText: "已记录 ¥18.50" })
  await expect(receipt).toContainText("已同步 · 通勤卡")
  expect(await list(page, "transactions")).toMatchObject({ total: 2, expense_cents: 2150 })
  await receipt.getByRole("button", { name: "撤销" }).click()
  await expect(page.getByText("已撤销这笔记账", { exact: true })).toBeVisible()
  expect(await list(page, "transactions")).toMatchObject({ total: 1, items: [{ id: earlier.id, amount_cents: 300 }] })
  expect(await list(page, "accounts")).toMatchObject({ items: [{ id: account.id, balance_cents: 9700 }] })
})

test.describe("3a 同页切换桌面与手机布局", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false })

  test("保留桌面编辑回执，关闭手机快记后可从顶栏新增账户", async ({ page }) => {
    await create(page, "accounts", bank)
    await page.goto("/#/ledger")
    await expect(page.getByRole("heading", { name: "明细", exact: true })).toBeVisible()
    await page.keyboard.press("n")
    const form = page.getByRole("dialog", { name: "记一笔" })
    await form.getByLabel("金额（元）").fill("18.50")
    await form.getByLabel("备注", { exact: true }).fill("桌面咖啡")
    await form.getByRole("button", { name: "保存", exact: true }).click()
    await expect(page.getByRole("status").filter({ hasText: "已记录 ¥18.50" })).toBeVisible()
    await page.getByText("桌面咖啡", { exact: true }).click()
    const editor = page.getByRole("dialog", { name: "编辑交易" })
    await editor.getByLabel("金额（元）").fill("16.50")
    await editor.getByRole("button", { name: "保存", exact: true }).click()
    const receipt = page.getByRole("status").filter({ hasText: "已记录 ¥16.50" })
    await expect(receipt).toContainText("已同步 · 通勤卡")

    // 仅切换哈希和视口，保留同一文档的回执、滚动位置和焦点。
    await page.goto("/#/")
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(receipt).toBeVisible()
    const quick = await openQuickEntry(page)
    const amount = quick.getByLabel("金额（元）")
    const keypad = quick.getByRole("group", { name: "数字键盘" })
    await expect(amount).toHaveAttribute("inputmode", "none")
    await keypad.getByRole("button", { name: "1", exact: true }).click()
    await keypad.getByRole("button", { name: "2", exact: true }).click()
    await keypad.getByRole("button", { name: "加", exact: true }).click()
    await keypad.getByRole("button", { name: "3", exact: true }).click()
    await expect(amount).toHaveValue("12+3")
    await keypad.getByRole("button", { name: "计算结果", exact: true }).click()
    await expect(amount).toHaveValue("15")
    await keypad.getByRole("button", { name: "收起键盘", exact: true }).click()
    await quick.getByRole("button", { name: /更多设置/, expanded: false }).click()
    await expect(quick.getByLabel("备注", { exact: true })).toBeVisible()
    await quick.getByRole("button", { name: "关闭", exact: true }).click({ timeout: 1500 })
    await expect(quick).toBeHidden()

    await page.goto("/#/accounts")
    const add = page.locator("main header").getByRole("button", { name: "新增账户", exact: true, includeHidden: true })
    await expect(add).toBeVisible()
    await expect(add).toBeEnabled()
    // 容许抽屉退场，不能靠等待 8 秒回执过期才让点击通过。
    await expect.poll(() => add.evaluate((button) => {
      const { left, top, width, height } = button.getBoundingClientRect()
      const x = left + width / 2
      const y = top + height / 2
      const hit = document.elementFromPoint(x, y)
      if (button.contains(hit)) return "新增账户"
      const bodyPointerEvents = getComputedStyle(document.body).pointerEvents
      const blocker = !hit ? "视口外"
        : hit.closest("[data-sonner-toast], [data-sonner-toaster]") ? "toast"
        : hit.closest("[data-vaul-overlay], [data-vaul-drawer], [role=dialog]") ? "drawer"
        : hit.closest(".sky-header-wrap, header") ? "header"
        : hit === document.body || bodyPointerEvents === "none" ? "body" : "其他"
      return { blocker, x, y, scrollY, bodyPointerEvents, hit: hit?.outerHTML.slice(0, 180) }
    }), { timeout: 1500, message: "账户顶栏新增按钮中心的实际命中元素" }).toBe("新增账户")
    await expect(receipt, "点击时桌面编辑回执仍在，避免回执过期掩盖遮挡").toBeVisible({ timeout: 1500 })
    await add.click({ timeout: 1500 })
    const account = page.getByRole("dialog", { name: "新增账户", exact: true })
    const name = account.getByRole("textbox", { name: "名称", exact: true })
    await expect(name).toBeVisible()
    await expect(name).not.toBeFocused()
    expect(await list(page, "transactions")).toMatchObject({ total: 1, items: [{ amount_cents: 1650, remark: "桌面咖啡" }] })
  })
})

for (const keep of [false, true]) {
  const choice = keep ? "保留为独立收入" : "一起删除"
  test(`B3 删除原支出须明确选择退款处理方式，确认${choice}`, async ({ page }) => {
    const account = await create(page, "accounts", bank)
    const common = { account_id: account.id, occurred_on: todayLocalISO() }
    const source = await create(page, "transactions", { ...common, type: "expense", amount_cents: 10000, remark: "运动鞋" })
    const refund = await create(page, "transactions", {
      ...common, type: "income", amount_cents: 3000, refund_of_id: source.id, remark: "退差价",
    })
    await page.goto("/#/ledger")
    await page.getByText("运动鞋", { exact: true }).click()
    const editor = page.getByRole("dialog", { name: "编辑交易" })
    await editor.getByRole("button", { name: "删除交易" }).click()
    const dialog = page.getByRole("dialog", { name: /删除有关联退款的支出/ })
    await expect(dialog).toContainText("退差价")
    await expect(dialog).toContainText("当前合计净支出 ¥70.00")
    await expect(dialog.getByRole("radio", { checked: false })).toHaveCount(3)
    await expect(dialog.getByRole("button", { name: "确认删除" })).toBeDisabled()
    await dialog.getByRole("radio", { name: new RegExp(`^${choice}`) }).check()
    expect(await list(page, "transactions")).toMatchObject({ total: 2, income_cents: 0, expense_cents: 7000 })

    const [result] = await Promise.all([
      page.waitForResponse(`**/transactions/${source.id}/delete-with-refunds`),
      dialog.getByRole("button", { name: keep ? "保留收入并删除原支出" : "一起删除 2 笔" }).click(),
    ])
    expect(result.status()).toBe(200)
    expect(result.request().postDataJSON()).toEqual({
      action: keep ? "keep_income" : "delete", base_updated_at: source.updated_at, refund_versions: { [refund.id]: refund.updated_at },
    })
    await expect(dialog).toBeHidden()
    await expect(editor).toBeHidden()
    await expect(page.getByText("运动鞋", { exact: true })).toHaveCount(0)
    expect(await list(page, "transactions")).toMatchObject({
      total: keep ? 1 : 0, income_cents: keep ? 3000 : 0, expense_cents: 0,
      items: keep ? [{ id: refund.id, refund_of_id: null, type: "income", amount_cents: 3000 }] : [],
    })
    expect(await list(page, "accounts")).toMatchObject({ items: [{ id: account.id, balance_cents: keep ? 13000 : 10000 }] })
  })
}
