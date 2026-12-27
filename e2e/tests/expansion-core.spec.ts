import { expect, type Page } from "@playwright/test"
import { startLedger, test as base, todayLocalISO } from "./ledgerServer"

const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const owner = { username: "Sky", password: "Secret12345" }
const bank = { type: "bank", name: "日常卡", initial_balance_cents: 10000 }

// 每条旅程独立建库。另一台设备必须有独立的 Cookie、登录状态和本机队列。
const test = base.extend<{ phone: Page }>({
  baseURL: async ({ serverDir }, use) => {
    const server = await startLedger(serverDir)
    try { await use(server.baseUrl) } finally { await server.stop() }
  },
  phone: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL, ...mobile })
    try { await use(await context.newPage()) } finally { await context.close() }
  },
})

test.beforeEach(async ({ page }) => {
  const init = await page.request.post("/api/v1/auth/init", { data: { ...owner, device_name: "书房电脑" } })
  expect(init.status()).toBe(201)
})

const scope = (book: string) => ({ "X-Book-ID": book })

async function create(page: Page, resource: "accounts" | "transactions", data: object, book = "main"): Promise<number> {
  const response = await page.request.post(`/api/v1/${resource}`, { data, headers: scope(book) })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  expect(id).toBeGreaterThan(0)
  return id
}

async function read(page: Page, path: string, book = "main") {
  const response = await page.request.get(`/api/v1/${path}`, { headers: scope(book) })
  expect(response.status()).toBe(200)
  return response.json()
}

function expense(account_id: number, amount_cents: number, remark: string) {
  return { type: "expense", account_id, amount_cents, remark, occurred_on: todayLocalISO() }
}

function row(page: Page, remark: string) {
  return page.getByRole("main").getByRole("button").filter({ has: page.getByText(remark, { exact: true }) })
}

function accountRow(page: Page, name: string) {
  return page.getByRole("group", { name: "账户列表" }).getByRole("button").filter({ has: page.getByText(name, { exact: true }) })
}

async function openTool(page: Page, label: string) {
  await page.goto("/#/tools")
  const main = page.getByRole("main")
  const catalog = main.locator("[data-tool-catalog]")
  await catalog.waitFor()
  const direct = catalog.getByRole("link", { name: label, exact: true })
  if (await direct.count()) {
    await direct.click()
    return
  }
  await main.getByRole("searchbox", { name: "搜索功能" }).fill(label)
  await main.getByRole("link", { name: label, exact: true }).click()
}

test("登录设备 · 手机登录并同步后，电脑远程退出该会话，旧 Cookie 和令牌都失效", async ({ page, phone, request }) => {
  const id = await create(page, "accounts", bank)
  await phone.goto("/#/ledger")
  await phone.getByLabel("用户名", { exact: true }).fill(owner.username)
  await phone.getByLabel("密码", { exact: true }).fill(owner.password)
  const login = phone.getByRole("button", { name: "登录", exact: true })
  const [accepted] = await Promise.all([phone.waitForResponse("**/api/v1/auth/login"), login.tap()])
  expect(accepted.status()).toBe(200)
  const { token } = await accepted.json()
  const bearer = () => request.get("/api/v1/accounts", { headers: { Authorization: `Bearer ${token}` } })
  expect((await bearer()).status()).toBe(200)
  await expect(phone.getByText("本月还没有记账", { exact: true })).toBeVisible()

  await openTool(page, "登录设备")
  const sessions = page.getByRole("list", { name: "登录会话" }).getByRole("listitem")
  const remote = sessions.filter({ has: page.getByRole("button", { name: /^退出 .+ 会话 #/ }) })
  await expect(sessions).toHaveCount(2)
  await expect(sessions.filter({ hasText: "书房电脑" })).toContainText("当前设备")
  await expect(remote).toContainText("尚未同步")

  const payload = expense(id, 1850, "手机午餐")
  const sync = await phone.request.post("/api/v1/transactions/sync", {
    data: { operations: [{ action: "create", op_id: "phone-lunch", client_key: "lunch", payload }] },
  })
  expect(sync.status()).toBe(200)
  expect(await sync.json()).toMatchObject({ results: [{ status: "applied", transaction: payload }] })
  await phone.reload()
  await expect(row(phone, payload.remark)).toContainText("−¥18.50")
  await page.getByRole("button", { name: "刷新", exact: true }).click()
  const lastSync = remote.getByText("最后同步", { exact: true }).locator("..").locator("time")
  await expect(lastSync).toHaveText(/\d{2}:\d{2}:\d{2}/)
  await remote.getByRole("button", { name: /^退出 / }).click()
  await page.getByRole("alertdialog", { name: /^退出会话 #/ }).getByRole("button", { name: "确认退出" }).click()
  await expect(page.getByText("没有其他登录设备", { exact: true })).toBeVisible()
  await expect(sessions).toHaveCount(1)
  await expect(sessions).toContainText(["书房电脑"])
  expect((await phone.request.get("/api/v1/accounts")).status()).toBe(401)
  expect((await bearer()).status()).toBe(401)
  await phone.reload()
  await expect(login).toBeEnabled()
  await expect(phone.getByText(payload.remark, { exact: true })).toHaveCount(0)
  await page.goto("/#/ledger")
  await expect(row(page, payload.remark)).toContainText("−¥18.50")
})

test("信用卡 · 账单日后消费单列，部分还款同步更新最低额、可用额度和两个账户", async ({ page }) => {
  const from = await create(page, "accounts", bank)
  const card = await create(page, "accounts", {
    name: "旅行信用卡", type: "credit", initial_balance_cents: 10001, credit_limit_cents: 30000,
  })
  // 取服务器的业务日期，确保今天在账单日之后，月初和月末也能复跑。
  const { as_of } = await read(page, `liabilities/cards/${card}`)
  const cutoff = Number(as_of.slice(-2)) <= 10 ? "15" : "1"
  await create(page, "transactions", { ...expense(card, 1234, "出账后车费"), occurred_on: as_of })
  await page.goto("/#/accounts")
  await expect(accountRow(page, "旅行信用卡")).toContainText("−¥112.35")
  await accountRow(page, "旅行信用卡").locator("..").getByRole("button", { name: "更多账户操作" }).click()
  await page.getByRole("menuitem", { name: "信用卡账单", exact: true }).click()
  await expect(page).toHaveURL(`/#/tools/cards?account=${card}`)
  await page.getByRole("button", { name: "账单设置" }).click()
  const settings = page.getByRole("dialog", { name: "账单设置" })
  await settings.getByLabel("每月账单日").fill(cutoff)
  await settings.getByLabel("每月还款日").fill("25")
  await settings.getByRole("button", { name: "保存设置" }).click()
  await expect(settings).toBeHidden()
  await expect(page.getByText(`每月 ${cutoff} 日出账，25 日还款`)).toBeVisible()

  const metric = (label: string) => page.locator("dt").filter({ hasText: label }).locator("..").locator("dd")
  await expect(metric("已出账")).toHaveText("¥100.01")
  await expect(metric("未出账")).toHaveText("¥12.34")
  await expect(metric("最低还款额（估算）")).toHaveText("¥10.01")
  await page.getByRole("button", { name: "还最低额" }).click()
  const form = page.getByRole("dialog", { name: "记一笔", exact: true })
  const amount = form.getByLabel("金额（元）")
  await expect(amount).toHaveValue("10.01")
  await expect(form.getByRole("group", { name: "转出账户" }).getByRole("button", { pressed: true })).toHaveText(bank.name)
  await expect(form.getByRole("group", { name: "转入账户" }).getByRole("button", { pressed: true })).toHaveText("旅行信用卡")
  await amount.fill("4.25")
  await form.getByRole("button", { name: "保存", exact: true }).click()
  await expect(form).toBeHidden()
  await expect(metric("出账后已还")).toHaveText("¥4.25")
  await expect(metric("最低还需还")).toHaveText("¥5.76")
  await expect(metric("未出账")).toHaveText("¥12.34")
  await expect(metric("总欠款")).toHaveText("¥108.10")
  await expect(metric("可用额度")).toHaveText("¥191.90")
  await page.getByRole("link", { name: "核对账户与信用额度" }).click()
  const detail = page.getByRole("main").locator("section").filter({ has: page.getByRole("heading", { name: "旅行信用卡", level: 2 }) })
  await expect(detail).toContainText("可用额度")
  await expect(detail).toContainText("¥191.90")
  await expect(accountRow(page, "旅行信用卡")).toContainText("−¥108.10")
  await expect(accountRow(page, bank.name)).toContainText("¥95.75")
  expect(await read(page, "transactions")).toMatchObject({
    total: 2, items: expect.arrayContaining([expect.objectContaining({
      type: "transfer", account_id: from, to_account_id: card, amount_cents: 425,
    })]),
  })
})

const family = "暖阳之家"
const mainEntry = "个人通勤"
const familyEntry = "家用果蔬"

async function setupFamily(page: Page) {
  const personal = await create(page, "accounts", bank)
  const tx = await create(page, "transactions", expense(personal, 1250, mainEntry))
  await page.goto("/#/ledger?all=1")
  await expect(row(page, mainEntry)).toContainText("−¥12.50")
  await openTool(page, "账本与成员")
  await page.getByLabel("账本名称").fill(family)
  await page.getByRole("button", { name: "家庭", exact: true }).click()
  const [created] = await Promise.all([
    page.waitForResponse(res => res.url().endsWith("/api/v1/books") && res.request().method() === "POST"),
    page.getByRole("button", { name: "创建账本", exact: true }).click(),
  ])
  expect(created.status()).toBe(201)
  const book = await created.json()
  expect(book).toMatchObject({ name: family, kind: "family", role: "owner", id: expect.stringMatching(/^[a-f0-9]{32}$/) })
  await expect(page.getByRole("status").filter({ hasText: family })).toContainText("已创建")
  const shared = await create(page, "accounts", { ...bank, name: "家庭卡", initial_balance_cents: 30000 }, book.id)
  const other = await create(page, "transactions", expense(shared, 3220, familyEntry), book.id)
  expect([shared, other]).toEqual([personal, tx])
  await page.getByRole("button", { name: `切换到${family}`, exact: true }).click()
  await expect(page.getByRole("button", { name: "切换到主账本" })).toBeEnabled()
  return { bookId: book.id as string, accountId: shared, transactionId: other }
}

test("多账本 · 同编号交易在家庭账本修改，切回主账本断网重读也不串账", async ({ page }) => {
  const { bookId, transactionId } = await setupFamily(page)
  await page.goto("/#/ledger?all=1")
  const entry = row(page, familyEntry)
  await expect(entry).toContainText("家庭卡")
  await expect(entry).toContainText("−¥32.20")
  await expect(row(page, mainEntry)).toHaveCount(0)
  await entry.getByText(familyEntry, { exact: true }).click()
  const edit = page.getByRole("dialog", { name: "编辑交易" })
  await edit.getByLabel("金额（元）").fill("28.60")
  const [updated] = await Promise.all([
    page.waitForResponse(res => res.url().endsWith(`/transactions/${transactionId}`) && res.request().method() === "PUT"),
    edit.getByRole("button", { name: "保存", exact: true }).click(),
  ])
  expect(updated.status()).toBe(200)
  expect(updated.request().headers()["x-book-id"]).toBe(bookId)
  await expect(edit).toBeHidden()
  await expect(entry).toContainText("−¥28.60")
  await page.reload()
  await expect(entry).toContainText("−¥28.60")
  await expect(row(page, mainEntry)).toHaveCount(0)
  await page.goto("/#/accounts")
  await expect(accountRow(page, "家庭卡")).toContainText("¥271.40")
  await page.getByRole("link", { name: /暖阳之家.*管理/ }).click()
  await page.getByRole("button", { name: "切换到主账本" }).click()
  await expect(page.getByRole("button", { name: `切换到${family}` })).toBeEnabled()

  // 两本都缓存过相同路径。只切断明细请求，确认主账本能读回自己旧的全时段快照。
  const transactions = /\/api\/v1\/transactions\?/
  await page.route(transactions, route => route.abort("failed"))
  const [failed] = await Promise.all([
    page.waitForEvent("requestfailed", req => transactions.test(req.url()) && !new URL(req.url()).searchParams.has("month")),
    page.goto("/#/ledger?all=1"),
  ])
  expect(failed.headers()["x-book-id"]).toBe("main")
  await expect(row(page, mainEntry)).toContainText("−¥12.50")
  await expect(row(page, mainEntry)).toContainText(bank.name)
  await expect(entry).toHaveCount(0)
  await page.unroute(transactions)
  await page.reload()
  await expect(row(page, mainEntry)).toContainText("−¥12.50")
  await expect(entry).toHaveCount(0)
  await page.goto("/#/accounts")
  await expect(accountRow(page, bank.name)).toContainText("¥87.50")
  expect(await read(page, "transactions")).toMatchObject({ total: 1, items: [{ id: transactionId, amount_cents: 1250 }] })
  expect(await read(page, "transactions", bookId)).toMatchObject({ total: 1, items: [{ id: transactionId, amount_cents: 2860 }] })
})

test("家庭成员 · 手机一次性加入，只读禁写，升权可新增，降权和移除立即生效", async ({ page, phone, request }) => {
  const { bookId, accountId, transactionId } = await setupFamily(page)
  const headers = scope(bookId)
  await page.getByLabel("成员称呼").fill("小禾")
  await page.getByRole("button", { name: "只读", exact: true }).click()
  await page.getByRole("button", { name: "生成邀请码" }).click()
  const invitation = page.getByRole("region", { name: "一次性邀请码" })
  await expect(invitation).toContainText("给小禾的邀请码")
  const code = await invitation.locator("code").innerText()
  await invitation.getByRole("button", { name: "完成" }).click()
  await expect(invitation).toHaveCount(0)

  await phone.goto("/")
  await phone.getByRole("button", { name: "加入家庭账本" }).tap()
  await phone.getByLabel("家庭邀请码").fill(code)
  await phone.getByRole("button", { name: "使用邀请码登录" }).tap()
  const member = phone.getByRole("main")
  const add = member.getByRole("button", { name: "记一笔", exact: true })
  await expect(member.getByRole("heading", { name: family })).toBeVisible()
  await expect(member.locator("header")).toContainText("小禾")
  await expect(member.locator("header")).toContainText("只读")
  await expect(member).toContainText(familyEntry)
  await expect(member).toContainText("−¥32.20")
  await expect(member).not.toContainText(mainEntry)
  await expect(add).toHaveCount(0)
  expect((await request.post("/api/v1/books/join", { data: { code } })).status()).toBe(400)
  const denied = expense(accountId, 810, "越权支出")
  const createAsMember = () => phone.request.post("/api/v1/transactions", { headers, data: denied })
  expect((await createAsMember()).status()).toBe(403)
  expect((await phone.request.get("/api/v1/transactions", { headers: scope("main") })).status()).toBe(403)
  expect((await phone.request.get("/api/v1/auth/devices", { headers })).status()).toBe(403)

  async function changeAccess(action: "改为可记账" | "改为只读" | "移除成员") {
    await page.getByRole("button", { name: action, exact: true }).click()
    const confirm = page.getByRole("alertdialog", { name: `${action}？` })
    await expect(confirm).toContainText("小禾")
    await confirm.getByRole("button", { name: action, exact: true }).click()
  }

  await page.getByRole("button", { name: "刷新成员" }).click()
  await expect(page.getByText("已加入", { exact: true })).toBeVisible()
  await changeAccess("改为可记账")
  await expect(page.getByRole("button", { name: "改为只读" })).toBeEnabled()
  await member.getByRole("button", { name: "刷新账本" }).tap()
  await expect(member.locator("header")).toContainText("可记账")
  await add.tap()
  const form = phone.getByRole("dialog", { name: "记一笔", exact: true })
  await form.getByLabel("金额（元）").fill("9.75")
  await form.getByLabel("备注", { exact: true }).fill("家庭早餐")
  await form.getByRole("button", { name: "保存", exact: true }).tap()
  await expect(form).toBeHidden()
  await expect(member).toContainText("家庭早餐")
  await expect(member).toContainText("−¥9.75")
  await expect(member).toContainText("¥258.05")
  expect((await phone.request.delete(`/api/v1/transactions/${transactionId}`, { headers })).status()).toBe(403)

  // 在成员尚未刷新权限时重发同一请求，验证服务端独立执行降权和撤销。
  await changeAccess("改为只读")
  await expect(page.getByRole("button", { name: "改为可记账" })).toBeEnabled()
  expect((await createAsMember()).status()).toBe(403)
  await member.getByRole("button", { name: "刷新账本" }).tap()
  await expect(member.locator("header")).toContainText("只读")
  await expect(add).toHaveCount(0)
  await changeAccess("移除成员")
  await expect(page.getByText("暂无家庭成员", { exact: true })).toBeVisible()
  expect((await createAsMember()).status()).toBe(401)
  expect((await phone.request.get("/api/v1/transactions", { headers })).status()).toBe(401)
  await phone.reload()
  await expect(phone.getByRole("button", { name: "登录", exact: true })).toBeEnabled()
  await expect(phone.getByText(familyEntry, { exact: true })).toHaveCount(0)
  await page.goto("/#/ledger?all=1")
  await expect(row(page, "家庭早餐")).toContainText("−¥9.75")
  await expect(row(page, familyEntry)).toContainText("−¥32.20")
  await expect(row(page, denied.remark)).toHaveCount(0)
  expect(await read(page, "transactions", bookId)).toMatchObject({ total: 2, expense_cents: 4195 })
  expect(await read(page, "transactions")).toMatchObject({ total: 1, items: [{ remark: mainEntry }] })
})

async function confirmHistory(page: Page, id: number, action: "restore" | "rollback", status: 200 | 409) {
  const verb = action === "restore" ? "恢复" : "回滚"
  const preview = page.getByRole("dialog", { name: `${verb}预览` })
  await preview.getByRole("button", { name: `继续${verb}` }).click()
  const confirm = page.getByRole("alertdialog", { name: `确定${verb}交易 #${id}？` })
  const [response] = await Promise.all([
    page.waitForResponse(`**/api/v1/transactions/${id}/${action}`),
    confirm.getByRole("button", { name: `确认${verb}` }).click(),
  ])
  expect(response.status()).toBe(status)
  await expect(preview).toBeHidden()
  return response
}

test.describe("窄屏", () => {
  test.use(mobile)

  test("回收站 · 删掉转账后两边余额还原，按原编号恢复，重复提交只计一次", async ({ page }) => {
    const from = await create(page, "accounts", bank)
    const to = await create(page, "accounts", { name: "零钱包", type: "cash", initial_balance_cents: 500 })
    const transfer = { ...expense(from, 2140, "周末取现"), type: "transfer", to_account_id: to }
    const id = await create(page, "transactions", transfer)
    await page.goto("/#/ledger")
    const entry = row(page, transfer.remark)
    await expect(entry).toContainText("日常卡 → 零钱包")
    await entry.getByText(transfer.remark, { exact: true }).tap()
    await page.getByRole("dialog", { name: "编辑交易" }).getByRole("button", { name: "删除交易" }).tap()
    await page.getByRole("alertdialog", { name: "删除这笔交易？" }).getByRole("button", { name: "删除", exact: true }).tap()
    await expect(page.getByText("本月还没有记账", { exact: true })).toBeVisible()
    await page.goto("/#/accounts")
    await expect(accountRow(page, bank.name)).toContainText("¥100.00")
    await expect(accountRow(page, "零钱包")).toContainText("¥5.00")

    await openTool(page, "历史与回收")
    await page.getByRole("button", { name: "回收站", exact: true }).tap()
    const deleted = page.getByRole("article").filter({ hasText: transfer.remark })
    await expect(deleted).toContainText("¥21.40")
    await deleted.getByRole("button", { name: "预览恢复" }).tap()
    const preview = page.getByRole("dialog", { name: "恢复预览" })
    await expect(preview).toContainText(`周末取现 · #${id}`)
    await expect(preview).toContainText("日常卡 → 零钱包")
    const restored = await confirmHistory(page, id, "restore", 200)
    expect(await restored.json()).toMatchObject({ ...transfer, id })
    await expect(page.getByText("回收站为空", { exact: true })).toBeVisible()
    const replay = await page.request.post(restored.url(), { data: restored.request().postDataJSON() })
    expect(replay.status()).toBe(409)
    await page.goto("/#/ledger")
    await expect(entry).toContainText("¥21.40")
    await page.goto("/#/accounts")
    await expect(accountRow(page, bank.name)).toContainText("¥78.60")
    await expect(accountRow(page, "零钱包")).toContainText("¥26.40")
  })
})

test("交易历史 · 预览后另一端改价，旧回滚被拒，重新核对后生成新版本", async ({ page }) => {
  const source = await create(page, "accounts", bank)
  const original = expense(source, 1260, "车站午餐")
  const id = await create(page, "transactions", original)
  const path = `/api/v1/transactions/${id}`
  const change = (amount_cents: number) => page.request.put(path, { data: { ...original, amount_cents } })
  expect((await change(2200)).status()).toBe(200)
  await page.goto("/#/ledger")
  const entry = row(page, original.remark)
  await expect(entry).toContainText("−¥22.00")
  await entry.getByRole("button", { name: `交易操作 编号 ${id}` }).click()
  await page.getByRole("menuitem", { name: "历史与回收" }).click()
  const firstEdit = page.getByRole("article").filter({ hasText: "修改交易" }).filter({ hasText: "¥12.60" })
  await expect(firstEdit).toContainText("¥22.00")
  await firstEdit.getByRole("button", { name: "预览回滚" }).click()
  const preview = page.getByRole("dialog", { name: "回滚预览" })
  await expect(preview).toContainText(/当前.*回滚后.*¥22\.00.*¥12\.60/s)

  const latest = await change(2640)
  expect(latest.status()).toBe(200)
  const conflict = await confirmHistory(page, id, "rollback", 409)
  await expect(page.getByRole("main").getByRole("alert")).toContainText((await conflict.json()).error.message)
  await expect(page.getByRole("article").filter({ hasText: "¥26.40" })).toContainText("修改交易")
  await firstEdit.getByRole("button", { name: "预览回滚" }).click()
  await expect(preview).toContainText(/当前.*回滚后.*¥26\.40.*¥12\.60/s)
  const applied = await confirmHistory(page, id, "rollback", 200)
  const saved = await applied.json()
  expect(saved).toMatchObject({ ...original, id })
  expect(Date.parse(saved.updated_at)).toBeGreaterThan(Date.parse((await latest.json()).updated_at))
  await expect(page.getByRole("article").filter({ hasText: "回滚交易" })).toContainText(/¥26\.40.*¥12\.60/s)
  await page.goto("/#/ledger")
  await expect(entry).toContainText("−¥12.60")
  await page.goto("/#/accounts")
  await expect(accountRow(page, bank.name)).toContainText("¥87.40")
})

function csv(...lines: string[]) {
  const content = ["交易日期,收支方向,金额,摘要,交易流水号", ...lines].join("\r\n")
  return { name: "对账.csv", mimeType: "text/csv", buffer: Buffer.from(content) }
}

async function previewBank(page: Page, file: string | ReturnType<typeof csv>, closing: string, status = 200) {
  await page.getByLabel("选择银行账单", { exact: true }).setInputFiles(file)
  await page.getByLabel(/银行期末余额（元|期末欠款（元/).fill(closing)
  const [preview] = await Promise.all([
    page.waitForResponse("**/api/v1/bank/preview"),
    page.getByRole("button", { name: "开始核对" }).click(),
  ])
  expect(preview.status()).toBe(status)
  return preview.json()
}

test("银行导入 · 拦截非法日期，带空行 CSV 与下载的 XLSX 模板预览收支一致且未入账", async ({ page }, info) => {
  const card = await create(page, "accounts", { name: "出行卡", type: "credit", initial_balance_cents: 0, credit_limit_cents: 50000 })
  await page.goto(`/#/tools/bank?account=${card}`)
  const [template] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "信用卡 XLSX" }).click(),
  ])
  const file = info.outputPath("credit.xlsx")
  await template.saveAs(file)
  const bad = csv("2026-02-30,消费,18.50,咖啡店,CARD-01")
  await previewBank(page, bad, "32.00", 400)
  await expect(page.getByRole("alert")).toContainText("第 2 行日期无效")

  const same = csv("2026-12-18,消费,18.50,咖啡店,CARD-01", "", "2026-12-18,消费,18.50,咖啡店,CARD-02", "2026-12-19,退款,5.00,订单退款,CARD-03")
  for (const [source, format] of [[same, "CSV"], [file, "XLSX"]] as const) {
    const report = await previewBank(page, source, "32.00")
    expect(report.lines).toMatchObject([
      { occurred_on: "2026-12-18", type: "expense", amount_cents: 1850, reference: "CARD-01" },
      { occurred_on: "2026-12-18", type: "expense", amount_cents: 1850, reference: "CARD-02" },
      { occurred_on: "2026-12-19", type: "income", amount_cents: 500, reference: "CARD-03" },
    ])
    await expect(page.getByText(`2026-12-18 至 2026-12-19 · ${format}`)).toBeVisible()
    const lines = page.getByRole("article")
    await expect(lines).toHaveCount(3)
    await expect(lines).toContainText([/支出.*¥18\.50.*CARD-01/s, /支出.*¥18\.50.*CARD-02/s, /收入.*¥5\.00.*订单退款/s])
    await page.getByRole("button", { name: "选中漏记项补录" }).click()
    await expect(page.getByText("预计补录后", { exact: true }).locator("..")).toContainText("¥32.00")
    await expect(page.getByText("银行 − 账面", { exact: true }).locator("..")).toContainText("¥0.00")
    await page.getByRole("button", { name: "返回调整" }).click()
  }
  expect(await read(page, "transactions")).toMatchObject({ total: 0 })
  expect(await read(page, "bank/reports")).toMatchObject({ total: 0 })
  await page.goto("/#/accounts")
  await expect(accountRow(page, "出行卡")).toContainText("¥0.00")
})

test("银行对账 · 手动区分同额手记、微信和支付宝，只补录漏记项，重传和解除均不重复扣款", async ({ page }) => {
  const account = await create(page, "accounts", bank)
  const manual = expense(account, 1850, "手写早餐")
  const hand = await create(page, "transactions", manual)
  const wx = await create(page, "transactions", { ...manual, remark: "公交充值", external_source: "wechat", external_ref: "WX-7" })
  const ali = await create(page, "transactions", { ...manual, remark: "杂货铺", external_source: "alipay", external_ref: "ALI-8" })
  const date = manual.occurred_on
  const bill = csv(`${date},支出,18.50,代扣一,B01`, `${date},支出,18.50,代扣二,B02`,
    `${date},支出,18.50,代扣三,B03`, `${date},支出,6.35,停车费,B04`)
  await page.goto("/#/accounts")
  await expect(accountRow(page, bank.name)).toContainText("¥44.50")
  await page.getByRole("button", { name: "更多账户操作" }).click()
  await page.getByRole("menuitem", { name: "导入账单" }).click()
  await expect(page).toHaveURL(`/#/tools/bank?account=${account}`)
  await previewBank(page, bill, "38.15")
  const difference = page.getByText("银行 − 账面", { exact: true }).locator("..")
  await expect(difference).toContainText("−¥6.35")
  const lines = page.getByRole("article")
  const choices = [[hand, "手记"], [wx, "微信"], [ali, "支付宝"]] as const
  for (const [i, [id, source]] of choices.entries()) {
    const line = lines.filter({ hasText: `B0${i + 1}` })
    await line.getByRole("button", { name: /关联流水/ }).click()
    const candidates = line.getByRole("button", { name: /^关联 #/ })
    await expect(candidates).toHaveCount(3 - i)
    await candidates.filter({ hasText: `#${id} · ${source}` }).click()
    await expect(line).toContainText(`将关联 #${id} · ${source}`)
    await expect(difference).toContainText("−¥6.35")
  }
  await lines.filter({ hasText: "停车费" }).getByRole("button", { name: /补录/ }).click()
  await expect(difference).toContainText("¥0.00")
  await page.getByRole("button", { name: /确认对账.*补录 1 笔/ }).click()
  const confirm = page.getByRole("alertdialog", { name: "确认日常卡的对账结果？" })
  await expect(confirm).toContainText("将补录 1 笔，关联 3 笔，忽略 0 笔")
  const [saved] = await Promise.all([
    page.waitForResponse("**/api/v1/bank/confirm"),
    confirm.getByRole("button", { name: "确认并保存" }).click(),
  ])
  expect(saved.status()).toBe(200)
  const report = await saved.json()
  expect(report).toMatchObject({ imported: 1, ledger_cents: 3815, difference_cents: 0 })
  await expect(page.getByText("确认后账面", { exact: true }).locator("..")).toContainText("¥38.15")
  await expect(lines.filter({ hasText: "停车费" })).toContainText("已补录 #")
  expect((await page.request.post(saved.url(), { data: saved.request().postDataJSON() })).status()).toBe(409)
  expect((await page.request.delete(`/api/v1/transactions/${hand}`)).status()).toBe(409)
  await page.getByRole("button", { name: "新建对账" }).click()
  await previewBank(page, bill, "38.15")
  await expect(lines).toHaveCount(4)
  await expect(lines).toContainText(Array(4).fill("重复拦截"))
  await expect(lines.getByRole("button", { name: /补录/ })).toHaveCount(0)
  await expect(difference).toContainText("¥0.00")

  await page.getByRole("button", { name: "返回调整" }).click()
  await page.getByRole("button", { name: "对账记录", exact: true }).click()
  await page.getByRole("button", { name: new RegExp(`#${report.id} · 日常卡`) }).click()
  const linked = lines.filter({ hasText: "B01" })
  await expect(linked).toContainText(`已关联 #${hand} · 手记`)
  await linked.getByRole("button", { name: "解除关联" }).click()
  await page.getByRole("alertdialog", { name: `解除与流水 #${hand} 的关联？` }).getByRole("button", { name: "解除关联" }).click()
  await expect(linked).toContainText(/已于.+解除关联/)
  await page.goto("/#/ledger?all=1")
  await expect(row(page, "停车费")).toContainText("−¥6.35")
  await expect(row(page, manual.remark)).toContainText("−¥18.50")
  expect(await read(page, "transactions")).toMatchObject({ total: 4, expense_cents: 6185 })
  await page.goto("/#/accounts")
  await expect(accountRow(page, bank.name)).toContainText("¥38.15")
})
