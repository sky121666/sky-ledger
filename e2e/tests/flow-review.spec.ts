import { expect, type Page } from "@playwright/test"
import { startLedger, test as base, todayLocalISO } from "./ledgerServer"

// 独立临时 SQLite 账本和浏览器上下文，单条运行时不依赖安装向导或其他用例。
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

test.beforeEach(async ({ page }) => {
  const init = await page.request.post("/api/v1/auth/init", { data: { username: "Sky", password: "Secret12345" } })
  expect(init.status()).toBe(201)
})

async function create(page: Page, resource: "accounts" | "transactions", data: object): Promise<number> {
  const response = await page.request.post(`/api/v1/${resource}`, { data })
  expect(response.status()).toBe(201)
  return (await response.json()).id
}

async function list(page: Page, resource: "accounts" | "transactions") {
  const response = await page.request.get(`/api/v1/${resource}`)
  expect(response.status()).toBe(200)
  return response.json()
}

const bank = { type: "bank", initial_balance_cents: 10000, note: "尾号4242" }

// 每条用例使用独立的浏览器上下文。直接读取已提交的队列，区分表单提示、内存投影和持久化结果。
async function readOutbox(page: Page) {
  return page.evaluate(() => new Promise<unknown[]>((resolve, reject) => {
    const open = indexedDB.open("sky_ledger_offline_v2")
    open.onupgradeneeded = () => open.transaction?.abort()
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const read = db.transaction("outbox", "readonly").objectStore("outbox").getAll()
      read.onsuccess = () => resolve(read.result)
      read.onerror = () => reject(read.error)
      db.close()
    }
  }))
}

test("A1 离线写入回滚后保留表单，重试联网只同步一笔", async ({ page, context }) => {
  const accountId = await create(page, "accounts", { ...bank, name: "招行储蓄卡" })
  await page.goto("/#/ledger")
  const main = page.getByRole("main")
  await expect(main.getByText("本月还没有记账", { exact: true })).toBeVisible()
  await page.keyboard.press("n")
  const form = page.getByRole("dialog", { name: "记一笔", exact: true })
  const amount = form.getByLabel("金额（元）")
  const remark = form.getByLabel("备注", { exact: true })
  const save = form.getByRole("button", { name: "保存", exact: true })
  await amount.fill("18.50")
  await remark.fill("离线咖啡")
  await form.getByRole("button", { name: "标签与统计选项" }).click()
  await form.getByLabel("标签", { exact: true }).fill("通勤,")
  const account = form.getByRole("group", { name: "付款账户" }).getByRole("button", { name: "招行储蓄卡" })
  await account.click()
  await expect(account).toHaveAttribute("aria-pressed", "true")

  // 仅中止首次 outbox 写事务，快照、队列读取和重试均使用浏览器真实的 IndexedDB。
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === "outbox") {
        IDBObjectStore.prototype.put = put
        request.addEventListener("success", () => this.transaction.abort(), { once: true })
      }
      return request
    }
  })
  await context.setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await save.click()
  await expect(form.getByRole("alert").filter({ hasText: /存储|未保存/ })).toBeVisible()
  await expect(amount).toHaveValue("18.50")
  await expect(remark).toHaveValue("离线咖啡")
  await expect(form.getByRole("button", { name: "#通勤", pressed: true })).toBeVisible()
  await expect(account).toHaveAttribute("aria-pressed", "true")
  expect(await readOutbox(page)).toEqual([])
  await expect(page.getByText("已存本机", { exact: true })).toHaveCount(0)
  await expect(page.locator("main").getByText("离线咖啡", { exact: true })).toHaveCount(0)

  await save.click()
  await expect(form).toBeHidden()
  const payload = { account_id: accountId, amount_cents: 1850, remark: "离线咖啡", tags: ["通勤"] }
  expect(await readOutbox(page)).toMatchObject([{ action: "create", status: "pending", payload }])
  const row = main.getByRole("button").filter({ has: page.getByText(payload.remark, { exact: true }), visible: true })
  await expect(row).toBeVisible()
  await expect(row.getByText("待同步", { exact: true })).toBeVisible()
  const [sync] = await Promise.all([
    page.waitForResponse("**/api/v1/transactions/sync"),
    context.setOffline(false),
  ])
  expect(sync.status()).toBe(200)
  expect(sync.request().postDataJSON().operations).toMatchObject([{ action: "create", payload }])
  await expect.poll(() => readOutbox(page)).toEqual([])
  await expect(row).toBeVisible()
  await expect(row.getByText("待同步", { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(row.getByText("待同步", { exact: true })).toHaveCount(0)
  expect(await list(page, "transactions")).toMatchObject({
    total: 1, items: [payload],
  })
})

test("A2/A3 同尾号卡分流，两笔咖啡保留首笔后重算重复项，预检过期须再次确认", async ({ page }) => {
  const icbc = await create(page, "accounts", { ...bank, name: "工行储蓄卡" })
  const cmb = await create(page, "accounts", { ...bank, name: "招行储蓄卡" })
  const date = todayLocalISO()
  const manual = { type: "expense", amount_cents: 1850, account_id: cmb, occurred_on: date, remark: "手记咖啡" }
  const manualId = await create(page, "transactions", manual)
  const csv = [
    "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号",
    ...["WX001", "WX002"].map((id) => `${date} 09:00:00,商户消费,咖啡店,咖啡,支出,18.50,招商银行储蓄卡(4242),支付成功,${id}`),
  ].join("\n")
  await page.goto("/#/ledger?action=import")
  const dialog = page.getByRole("dialog")
  const waitImport = (dryRun: boolean) => page.waitForResponse((response) =>
    response.url().endsWith("/transactions/import/csv") && response.request().postDataJSON().dry_run === dryRun,
  )
  const [first] = await Promise.all([
    waitImport(true),
    dialog.locator('input[type="file"][accept*="csv"]').setInputFiles({
      name: "wechat.csv", mimeType: "text/csv", buffer: Buffer.from(csv),
    }),
  ])
  expect(first.status()).toBe(200)
  const initial = await first.json()
  const matched = { account_id: cmb, account_match: "auto", amount_cents: 1850 }
  expect(initial).toMatchObject({
    ready_count: 1, skipped: 1,
    preview_rows: [{ ...matched, status: "duplicate" }, { ...matched, status: "ready" }],
  })
  const [one, two] = initial.preview_rows
  const lines = dialog.getByRole("article")
  await expect(lines).toHaveCount(2)
  await expect(lines).toContainText(["招行储蓄卡", "招行储蓄卡"])
  const [recheck] = await Promise.all([
    waitImport(true),
    lines.first().getByRole("button", { name: /^保留/, pressed: false }).click(),
  ])
  expect(recheck.status()).toBe(200)
  const choices = recheck.request().postDataJSON()
  expect(choices.force_row_keys).toEqual([one.row_key])
  const updated = await recheck.json()
  expect(updated).toMatchObject({
    ready_count: 1, skipped: 1, preview_token: expect.stringMatching(/.+/),
    account_breakdown: [{ account_id: cmb, count: 1, expense_cents: 1850 }],
    preview_rows: [{ row_key: one.row_key, status: "ready" }, { row_key: two.row_key, status: "duplicate" }],
  })
  await expect(lines.nth(1).getByRole("button", { name: /^保留/, pressed: false })).toBeVisible()
  await expect(dialog.getByRole("status").filter({ hasText: /入账/ })).toContainText(/入账\s*1\s*笔.*跳过\s*1\s*笔/)
  const confirm = dialog.getByRole("button", { name: /确认导入.*1\s*笔/ })
  await expect(confirm).toBeEnabled()

  // 另一端修改手记后，旧预检不能写入或自动重试。
  const edit = await page.request.put(`/api/v1/transactions/${manualId}`, { data: { ...manual, remark: "手记咖啡已更正" } })
  expect(edit.status()).toBe(200)
  const [stale, renewed] = await Promise.all([waitImport(false), waitImport(true), confirm.click()])
  expect(stale.request().postDataJSON()).toEqual({ ...choices, dry_run: false, preview_token: updated.preview_token })
  expect(stale.status()).toBe(409)
  expect(renewed.status()).toBe(200)
  const latest = await renewed.json()
  expect(latest.preview_token).toBeTruthy()
  expect(latest.preview_token).not.toBe(updated.preview_token)
  await expect(dialog.getByRole("alert")).toBeVisible()
  await expect(lines.nth(1)).toContainText("手记咖啡已更正")
  expect((await list(page, "transactions")).total).toBe(1)

  const [saved] = await Promise.all([waitImport(false), confirm.click()])
  expect(saved.request().postDataJSON()).toEqual({ ...choices, dry_run: false, preview_token: latest.preview_token })
  expect(saved.status()).toBe(200)
  const result = await saved.json()
  expect(result).toMatchObject({
    imported: 1, skipped: 1,
    preview_rows: [{ row_key: one.row_key, status: "imported" }, { row_key: two.row_key, status: "duplicate" }],
  })
  expect(result.batch_id).toBeGreaterThan(0)
  const receipt = dialog.getByRole("status")
  await expect(receipt).toContainText(`#${result.batch_id}`)
  await expect(receipt).toContainText(/已导入\s*1\s*笔.*跳过\s*1\s*笔/)
  await dialog.getByRole("button", { name: "完成", exact: true }).click()
  await expect(dialog).toBeHidden()
  const ledger = await list(page, "transactions")
  expect(ledger.total).toBe(2)
  expect(ledger.items).toContainEqual(expect.objectContaining({ external_ref: "WX001", account_id: cmb, amount_cents: 1850 }))
  expect((await list(page, "accounts")).items).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: icbc, balance_cents: 10000 }),
    expect.objectContaining({ id: cmb, balance_cents: 6300 }),
  ]))
})

test("B8 从首页直达指定交易，仅修改其备注，保留未分类状态和标签", async ({ page }) => {
  const accountId = await create(page, "accounts", { ...bank, name: "常用卡" })
  const expense = { type: "expense", account_id: accountId, category_id: null, amount_cents: 1850, occurred_on: todayLocalISO() }
  const target = await create(page, "transactions", { ...expense, remark: "早班咖啡", tags: ["早班"] })
  const other = await create(page, "transactions", { ...expense, remark: "晚班咖啡", tags: ["晚班"] })
  expect((await list(page, "transactions")).items).toContainEqual(
    expect.objectContaining({ id: target, category_id: null, tags: ["早班"] }),
  )
  await page.goto("/#/")
  const recent = page.getByRole("main").locator("section").filter({
    has: page.getByRole("heading", { name: "最近交易", exact: true }),
  })
  const recentEntry = (remark: string) => recent.getByRole("button").filter({
    has: page.getByText(remark, { exact: true }), visible: true,
  })
  await expect(recentEntry("晚班咖啡")).toBeVisible()
  await recentEntry("早班咖啡").click()
  const detail = page.getByRole("dialog", { name: "交易详情" })
  await expect(detail.getByText("早班咖啡", { exact: true })).toBeVisible()
  await expect(detail.getByText("早班", { exact: true })).toBeVisible()
  await detail.getByRole("button", { name: /编辑/ }).click()
  const editor = page.getByRole("dialog", { name: "编辑交易" })
  const remark = editor.getByLabel("备注", { exact: true })
  await expect(remark).toHaveValue("早班咖啡")
  await remark.fill("早班拿铁")
  const [edit] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === "PUT" && /\/transactions\/\d+$/.test(response.url())),
    editor.getByRole("button", { name: "保存", exact: true }).click(),
  ])
  expect(new URL(edit.url()).pathname).toBe(`/api/v1/transactions/${target}`)
  expect(edit.status()).toBe(200)
  expect(edit.request().postDataJSON()).toMatchObject({ category_id: null, tags: ["早班"], remark: "早班拿铁" })
  await expect(editor).toBeHidden()
  await expect(page).toHaveURL(/#\/$/)
  await expect(recentEntry("早班拿铁")).toBeVisible()
  await expect(recentEntry("晚班咖啡")).toBeVisible()
  expect((await list(page, "transactions")).items).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...expense, id: target, remark: "早班拿铁", tags: ["早班"] }),
    expect.objectContaining({ ...expense, id: other, remark: "晚班咖啡", tags: ["晚班"] }),
  ]))
})
