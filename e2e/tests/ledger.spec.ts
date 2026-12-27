import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import zlib from "node:zlib"
import { expect, type BrowserContext, type Page } from "@playwright/test"
import { startLedger, test, todayLocalISO } from "./ledgerServer"

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const byte of buf) {
    c ^= byte
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const name = Buffer.from(type, "ascii")
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0)
  return Buffer.concat([len, name, data, crc])
}

function makeHighResPNG(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let seed = 0x12345678
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const p = row + 1 + x * 3
      raw[p] = (x ^ y ^ (seed >>> 24)) & 0xff
      raw[p + 1] = ((x * 3 + y * 5) ^ (seed >>> 16)) & 0xff
      raw[p + 2] = ((x * 7 - y * 2) ^ (seed >>> 8)) & 0xff
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 1 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

test.describe.serial("sky账本 V2 核心端到端流程", () => {
  let tmpDir = ""
  let baseUrl = ""
  let mockAIUrl = ""
  let dbDriver = "sqlite"
  let stopServer: (() => Promise<void>) | undefined
  let mockAIServer: http.Server | undefined
  let context: BrowserContext | undefined
  let page: Page
  let backupPath = ""
  let lastVisionImage: { mime: string; bytes: number } | null = null

  function ledgerRow(remark: string) {
    return page.getByRole("main").getByRole("button").filter({ has: page.getByText(remark, { exact: true }) })
  }

  test.beforeAll(async ({ browser, serverDir }) => {
    tmpDir = serverDir
    // Local mock OpenAI-compatible AI server (no external network access).
    mockAIServer = http.createServer((req, res) => {
      res.setHeader("Content-Type", "application/json")
      if (req.url?.startsWith("/v1/models")) {
        res.end(JSON.stringify({ data: [{ id: "mock-chat-v1", display_name: "Mock Chat" }] }))
        return
      }
      if (req.url?.startsWith("/v1/chat/completions")) {
        const chunks: Buffer[] = []
        req.on("data", (chunk: Buffer) => chunks.push(chunk))
        req.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8")
          if (body.includes('"image_url"')) {
            const match = body.match(/data:([^;]+);base64,([A-Za-z0-9+/=]+)/)
            if (match) lastVisionImage = { mime: match[1], bytes: Buffer.from(match[2], "base64").length }
            const content = JSON.stringify({
              type: "expense",
              amount_yuan: "45.80",
              occurred_on: todayLocalISO(),
              remark: "山姆会员店 · 牛肉卷",
              category_name: "餐饮",
              tags: ["小票识别"],
            })
            res.end(JSON.stringify({ choices: [{ message: { content } }] }))
            return
          }
          res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }))
        })
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: "not found" }))
    })
    await new Promise<void>((resolve) => mockAIServer!.listen(0, "127.0.0.1", resolve))
    const aiAddr = mockAIServer.address()
    const aiPort = typeof aiAddr === "object" && aiAddr ? aiAddr.port : 0
    mockAIUrl = `http://127.0.0.1:${aiPort}/v1`

    const server = await startLedger(serverDir)
    baseUrl = server.baseUrl
    dbDriver = server.dbDriver
    stopServer = server.stop
    context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
    page = await context.newPage()
  })

  test.afterAll(async () => {
    if (context) await context.close()
    await stopServer?.()
    if (mockAIServer) await new Promise<void>((resolve) => mockAIServer!.close(() => resolve()))
  })

  test("1. 首次安装 3 步引导向导", async () => {
    const healthRes = await page.request.get(`${baseUrl}/api/v1/health`)
    const health = (await healthRes.json()) as { db_driver: string; schema_version: number; encryption_enabled: boolean }
    expect(health.db_driver).toBe(dbDriver)
    expect(health.schema_version).toBe(12)
    expect(health.encryption_enabled).toBe(true)

    await page.goto(baseUrl)
    await expect(page.getByText(dbDriver === "postgres" ? "PostgreSQL" : "SQLite").filter({ visible: true }).first()).toBeVisible()
    await page.getByLabel("用户名", { exact: true }).fill("Sky")
    await page.getByLabel("密码", { exact: true }).fill("Secret12345")
    await page.getByLabel("确认密码", { exact: true }).fill("Secret12345")
    await page.getByRole("button", { name: "创建账本" }).click()

    await expect(page.getByRole("heading", { name: "初始化账本" })).toBeVisible()
    await expect(page.getByText("密钥已加密")).toBeVisible()
    await page.getByLabel("账户名称").fill("招行储蓄卡")
    await page.getByLabel("初始余额（元）").fill("1000")
    await page.getByLabel("本月预算（可选）").fill("500")
    await page.getByRole("button", { name: "保存并继续" }).click()

    await expect(page.getByRole("heading", { name: "安装完成" })).toBeVisible()
    await expect(page.getByText("已创建账户「招行储蓄卡」")).toBeVisible()
    await expect(page.getByRole("button", { name: "记一笔", exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "导入我的账单" })).toBeVisible()
    await page.getByRole("button", { name: "进入工作台" }).click()

    await expect(page.getByRole("main").getByText("招行储蓄卡").first()).toBeVisible()
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
    await page.reload()
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
  })

  test("2. 登出与登录闭环（含错误密码提示）", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: /服务连接/ }).click()
    await expect(page.getByRole("dialog", { name: "服务连接与加密" }).getByText("已加密")).toBeVisible()
    await page.getByRole("button", { name: "关闭" }).click()
    await page.getByRole("button", { name: /昵称、密码与退出/ }).click()
    const [logout] = await Promise.all([
      page.waitForResponse("**/api/v1/auth/logout"),
      page.getByRole("button", { name: "退出登录", exact: true }).click(),
    ])
    expect(logout.status()).toBe(200)
    const login = page.getByRole("button", { name: "登录", exact: true })
    await expect(login).toBeVisible()
    await expect(page.getByLabel("用户名", { exact: true })).toHaveValue("Sky")
    await page.getByLabel("密码", { exact: true }).fill("wrong-pass")
    const [denied] = await Promise.all([page.waitForResponse("**/api/v1/auth/login"), login.click()])
    expect(denied.status()).toBe(401)
    await expect(page.getByRole("alert")).toContainText((await denied.json()).error.message)

    await page.getByLabel("密码", { exact: true }).fill("Secret12345")
    const [accepted] = await Promise.all([page.waitForResponse("**/api/v1/auth/login"), login.click()])
    expect(accepted.status()).toBe(200)
    await expect(page.getByRole("dialog", { name: "账号与密码" })).toBeVisible()
    await page.getByRole("button", { name: "关闭" }).click()
    await expect(page.getByRole("heading", { name: "设置", exact: true })).toBeVisible()
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByRole("main").getByText("招行储蓄卡").first()).toBeVisible()
  })

  test("3. 核心记账、预算超支、编辑与删除回滚", async () => {
    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByRole("heading", { name: "明细", exact: true })).toBeVisible()
    await page.keyboard.press("n")
    await expect(page.getByRole("heading", { name: "记一笔" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("600")
    await page.getByLabel("备注", { exact: true }).fill("大额测试")
    await page.getByRole("button", { name: "保存", exact: true }).click()

    const entry = ledgerRow("大额测试")
    await expect(entry).toBeVisible()
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥400.00").first()).toBeVisible()
    await expect(page.getByText(/超支|120%/).first()).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByRole("heading", { name: "明细", exact: true })).toBeVisible()
    await entry.getByText("大额测试", { exact: true }).click()
    await expect(page.getByRole("heading", { name: "编辑交易" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("300")
    await page.getByRole("button", { name: "保存", exact: true }).click()
    await expect(page.getByRole("dialog", { name: "编辑交易" })).toBeHidden()

    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥700.00").first()).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByRole("heading", { name: "明细", exact: true })).toBeVisible()
    await entry.getByText("大额测试", { exact: true }).click()
    await page.getByRole("button", { name: "删除交易" }).click()
    await page.getByRole("alertdialog", { name: "删除这笔交易？" }).getByRole("button", { name: "删除", exact: true }).click()

    await expect(page.getByText("大额测试")).toHaveCount(0)
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
  })

  test("3a. 手机端记一笔主路径保持紧凑", async () => {
    // 延续上一条删除交易后的桌面页面，切换视口时保留回执、滚动位置和焦点。
    const mobile = page
    try {
      await mobile.setViewportSize({ width: 390, height: 844 })
      await mobile.goto(`${baseUrl}/#/ledger`)
      const form = mobile.getByRole("dialog", { name: "记一笔", exact: true })
      const amount = form.getByLabel("金额（元）")
      await test.step("从手机主导航打开记账，金额框使用自定义键盘且不抢焦点", async () => {
        await mobile.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "记一笔", exact: true }).click()
        await expect(form).toBeVisible()
        await expect(amount).toHaveAttribute("inputmode", "none")
        await expect(amount).not.toBeFocused()
        await expect(form.getByRole("group", { name: "数字键盘" })).toBeVisible()
        await expect(form.getByRole("group", { name: "付款账户" }).getByRole("button", { name: "招行储蓄卡", pressed: true })).toBeVisible()
        await expect(form.getByRole("group", { name: "分类" }).getByRole("button", { pressed: true })).toHaveCount(1)
      })
      await test.step("通过数字键盘输入并计算算式，收起键盘后展开备注并关闭抽屉", async () => {
        const keypad = form.getByRole("group", { name: "数字键盘" })
        await keypad.getByRole("button", { name: "1", exact: true }).click()
        await keypad.getByRole("button", { name: "2", exact: true }).click()
        await keypad.getByRole("button", { name: "加", exact: true }).click()
        await keypad.getByRole("button", { name: "3", exact: true }).click()
        await expect(amount).toHaveValue("12+3")
        await keypad.getByRole("button", { name: "计算结果", exact: true }).click()
        await expect(amount).toHaveValue("15")
        await keypad.getByRole("button", { name: "收起键盘", exact: true }).click()
        await form.getByRole("button", { name: /更多设置/, expanded: false }).click()
        await expect(form.getByLabel("备注", { exact: true })).toBeVisible()
        await form.getByRole("button", { name: "关闭", exact: true }).click()
        await expect(form).toBeHidden()
      })
      const account = mobile.getByRole("dialog", { name: "新增账户", exact: true })
      await test.step("检查账户页顶栏按钮可见且中心未被遮挡，点击新增账户", async () => {
        await mobile.goto(`${baseUrl}/#/accounts`)
        const header = mobile.getByRole("main").locator("header")
        await expect(header.getByRole("heading", { name: "账户", exact: true })).toBeVisible()
        const add = header.getByRole("button", { name: "新增账户", exact: true })
        await expect(add).toBeVisible()
        await expect(add).toBeEnabled()
        const deadline = Date.now() + 1500
        await expect.poll(() => add.evaluate((button) => {
          const { left, top, width, height } = button.getBoundingClientRect()
          const x = left + width / 2
          const y = top + height / 2
          const hit = document.elementFromPoint(x, y)
          if (button.contains(hit)) return "新增账户"
          const blocker = !hit ? "视口外"
            : hit.closest("[data-sonner-toast], [data-sonner-toaster]") ? "toast"
            : hit.closest("[data-vaul-overlay], [data-vaul-drawer], [data-slot='dialog-content']") ? "drawer"
            : hit.closest(".sky-header-wrap, header") ? "header"
            : hit === document.body || hit === document.documentElement ? "body" : "其他"
          const selector = hit && [hit.localName, ...Array.from(hit.classList).slice(0, 3).map((c) => CSS.escape(c))].join(".")
          return { blocker, x, y, hit: hit && `<${hit.localName}>`, selector }
        }), { timeout: 1500, intervals: [50, 100, 150] }).toBe("新增账户")
        await add.click({ timeout: Math.max(1, deadline - Date.now()) })
      })
      await test.step("新增账户抽屉显示名称框且不抢焦点，可在抽屉内关闭", async () => {
        await expect(account).toBeVisible()
        const name = account.getByRole("textbox", { name: "名称", exact: true })
        await expect(name).toBeVisible()
        await expect(name).not.toBeFocused()
        await account.getByRole("button", { name: "关闭", exact: true }).click()
        await expect(account).toBeHidden()
      })
    } finally {
      await mobile.setViewportSize({ width: 1440, height: 900 })
    }
  })

  test("4. 账单 CSV 预检与导入", async () => {
    const iso = todayLocalISO()
    const csvPath = path.join(tmpDir, "import.csv")
    fs.writeFileSync(
      csvPath,
      `type,amount_cents,occurred_on,remark\nexpense,2500,${iso},CSV午餐\nexpense,1500,${iso},CSV咖啡\n`,
      "utf8",
    )
    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByRole("button", { name: "工具" }).click()
    await page.getByRole("menuitem", { name: "导入微信 / 支付宝 / CSV" }).click()
    const dialog = page.getByRole("dialog", { name: "导入与导出" })
    await expect(dialog).toBeVisible()
    await dialog.locator('input[type="file"][accept*="csv"]').setInputFiles(csvPath)
    const confirmBtn = dialog.getByRole("button", { name: /确认导入.*2\s*笔/ })
    await expect(confirmBtn).toBeEnabled()
    await confirmBtn.click()
    const receipt = page.getByRole("dialog", { name: "导入完成" })
    await expect(receipt.getByRole("status")).toContainText(/已导入\s*2\s*笔.*跳过\s*0\s*笔/)
    await receipt.getByRole("button", { name: "完成", exact: true }).click()
    await expect(receipt).toBeHidden()
    await expect(page.getByRole("main").getByText("CSV午餐")).toBeVisible()
    await expect(page.getByRole("main").getByText("CSV咖啡")).toBeVisible()
  })

  test("5. AI 服务商获取模型、保存与探测", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: /模型服务/ }).click()
    await page.getByRole("button", { name: "新增", exact: true }).click()
    await page.getByLabel("名称", { exact: true }).fill("MockAI")
    await page.getByLabel("服务地址").fill(mockAIUrl)
    await page.getByLabel("密钥", { exact: true }).fill("sk-e2e-mock-1234")
    await page.getByRole("switch", { name: "默认服务商" }).click()
    await page.getByRole("switch", { name: "允许发送账单内容" }).click()
    await page.getByRole("switch", { name: "允许访问本机或内网地址" }).click()
    await page.getByRole("button", { name: "获取", exact: true }).click()

    await expect(page.getByText("服务商返回 1 个文本模型")).toBeVisible()
    await expect(page.locator('input[name="model"]')).toHaveValue("mock-chat-v1")
    await page.getByRole("button", { name: "保存", exact: true }).click()

    const drawer = page.getByRole("dialog", { name: "模型服务" })
    await expect(drawer.getByText("MockAI")).toBeVisible()
    await drawer.getByRole("button", { name: "探测" }).click()
    await expect(drawer.getByText(/^\d+\s*ms$/)).toBeVisible()
  })

  test("5a. AI 小票图片识别、预览回填与入账", async () => {
    const highResPng = makeHighResPNG(1800, 1200)
    expect(highResPng.length).toBeGreaterThan(200 * 1024)
    lastVisionImage = null
    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByRole("heading", { name: "明细", exact: true })).toBeVisible()
    await page.keyboard.press("n")
    const form = page.getByRole("dialog", { name: "记一笔" })
    await form.getByRole("button", { name: "AI 一句话 / 小票识别", expanded: false }).click()
    await form.getByLabel("上传小票", { exact: true }).setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: highResPng,
    })
    await expect(form.getByRole("img", { name: "小票预览" })).toBeVisible()
    await expect(form.getByText("receipt.png")).toBeVisible()
    await form.getByRole("button", { name: "识别", exact: true }).click()

    await expect(form.getByText("AI 视觉")).toBeVisible()
    expect(lastVisionImage).not.toBeNull()
    expect(lastVisionImage!.mime).toBe("image/jpeg")
    expect(lastVisionImage!.bytes).toBeGreaterThan(1000)
    expect(lastVisionImage!.bytes).toBeLessThanOrEqual(1536 * 1024)
    expect(lastVisionImage!.bytes).toBeLessThan(highResPng.length)
    await expect(form.getByText("山姆会员店 · 牛肉卷")).toBeVisible()
    await expect(form.getByText("¥45.80")).toBeVisible()
    await expect(form.getByText(`餐饮 · ${todayLocalISO()}`)).toBeVisible()
    await expect(form.getByText("#小票识别").first()).toBeVisible()

    await form.getByRole("button", { name: "回填" }).click()
    await expect(form.getByLabel("金额（元）")).toHaveValue("45.80")
    await expect(form.getByLabel("备注", { exact: true })).toHaveValue("山姆会员店 · 牛肉卷")
    await expect(form.getByRole("group", { name: "分类" }).getByRole("button", { name: "餐饮", pressed: true })).toBeVisible()
    await expect(form.getByRole("button", { name: "#小票识别", pressed: true })).toBeVisible()
    await form.getByRole("button", { name: "保存", exact: true }).click()
    await expect(form).toBeHidden()
    const entry = ledgerRow("山姆会员店 · 牛肉卷")
    await expect(entry).toBeVisible()
    await expect(entry.getByText("#小票识别")).toBeVisible()
  })

  test("6. 数据备份导出、清空与恢复后可继续记账", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: /备份与恢复/ }).click()
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "导出备份" }).click(),
    ])
    backupPath = path.join(tmpDir, "backup.json")
    await download.saveAs(backupPath)
    expect(fs.statSync(backupPath).size).toBeGreaterThan(200)
    expect(JSON.parse(fs.readFileSync(backupPath, "utf8")).schema_version).toBe(1)

    async function confirmReplacement(action: "clear-data" | "restore") {
      const restore = action === "restore"
      const dialog = page.getByRole("alertdialog", { name: restore ? "恢复备份？" : "清空账务数据？" })
      await expect(dialog).toBeVisible()
      const [response] = await Promise.all([
        page.waitForResponse(`**/api/v1/backup/${action}`),
        page.waitForEvent("load"),
        dialog.getByRole("button", { name: restore ? "替换并恢复" : "确认清空", exact: true }).click(),
      ])
      expect(response.status()).toBe(200)
      await expect(page.getByRole("dialog", { name: "本地备份与重置" })).toBeVisible()
    }

    await page.getByRole("button", { name: "清空账务" }).click()
    await confirmReplacement("clear-data")
    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByText("本月还没有记账")).toBeVisible()

    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: /备份与恢复/ }).click()
    await page.getByLabel("选择备份", { exact: true }).setInputFiles(backupPath)
    await confirmReplacement("restore")

    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByText("CSV午餐")).toBeVisible()
    await page.keyboard.press("n")
    await page.getByLabel("金额（元）").fill("10")
    await page.getByLabel("备注", { exact: true }).fill("恢复后记账")
    await page.getByRole("button", { name: "保存", exact: true }).click()
    await expect(page.getByText("恢复后记账")).toBeVisible()
  })

  test("7. 后端断联冷启动缓存、离线暂存待同步与恢复自动同步", async () => {
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByRole("main").getByText("招行储蓄卡").first()).toBeVisible()
    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByText("恢复后记账")).toBeVisible()

    // 模拟桌面/移动原生壳：本地资源可加载，但后端 API 不可达
    const blockApi = (route: import("@playwright/test").Route) => route.abort("failed")
    await page.route("**/api/v1/**", blockApi)
    await page.reload()
    await expect(page.getByText("恢复后记账")).toBeVisible()

    await page.keyboard.press("n")
    await expect(page.getByRole("heading", { name: "记一笔" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("33")
    await page.getByLabel("备注", { exact: true }).fill("离线咖啡")
    await page.getByRole("button", { name: "保存", exact: true }).click()

    const row = ledgerRow("离线咖啡")
    await expect(row).toBeVisible()
    await expect(row).toContainText("待同步")
    await expect(page.getByRole("button", { name: /同步状态/ })).toBeVisible()

    await page.unroute("**/api/v1/**", blockApi)
    const [sync] = await Promise.all([
      page.waitForResponse("**/api/v1/transactions/sync"),
      page.evaluate(() => window.dispatchEvent(new Event("online"))),
    ])
    expect(sync.status()).toBe(200)
    expect(sync.request().postDataJSON().operations).toMatchObject([
      { action: "create", payload: { amount_cents: 3300, remark: "离线咖啡" } },
    ])
    await expect(row).not.toContainText("待同步")
    await page.reload()
    await expect(row).toBeVisible()
    await expect(row).not.toContainText("待同步")
  })

  test("8. 跨端疑似重复检测与合并去重", async () => {
    const iso = todayLocalISO()
    const accRes = await page.request.get(`${baseUrl}/api/v1/accounts`)
    const accData = (await accRes.json()) as { items: Array<{ id: number; balance_cents: number }> }
    const accId = accData.items[0].id
    const beforeBalance = accData.items[0].balance_cents

    const dinner = { type: "expense", amount_cents: 4200, account_id: accId, tags: [], occurred_on: iso, remark: "跨端重复晚餐" }
    const r1 = await page.request.post(`${baseUrl}/api/v1/transactions`, { data: { ...dinner, client_key: "e2e-dup-1" } })
    expect(r1.status()).toBe(201)
    const original = await r1.json()
    const r2 = await page.request.post(`${baseUrl}/api/v1/transactions`, { data: { ...dinner, client_key: "e2e-dup-2" } })
    expect(r2.status()).toBe(201)
    const duplicate = await r2.json()
    expect(duplicate.suspect_of_id).toBe(original.id)

    // 同秒创建的两笔可能版本相同，给新交易补标签后才能检出版本传反。
    const duplicateUrl = `${baseUrl}/api/v1/transactions/${duplicate.id}`
    const amended = await page.request.put(duplicateUrl, {
      data: { ...dinner, tags: ["手机补记"], base_updated_at: duplicate.updated_at },
    })
    expect(amended.status()).toBe(200)
    const current = await amended.json()
    expect(current.suspect_of_id).toBe(original.id)
    expect(current.updated_at).not.toBe(original.updated_at)
    expect(current.updated_at).not.toBe(duplicate.updated_at)
    const resolveUrl = `${duplicateUrl}/resolve-duplicate`
    const merge = { action: "merge", base_updated_at: current.updated_at, original_updated_at: original.updated_at }
    for (const data of [
      { action: "merge", base_updated_at: current.updated_at },
      { action: "merge", original_updated_at: original.updated_at },
      { ...merge, base_updated_at: duplicate.updated_at },
      { ...merge, original_updated_at: current.updated_at },
    ]) {
      const rejected = await page.request.post(resolveUrl, { data })
      expect(rejected.status(), JSON.stringify(data)).toBe(409)
    }

    await page.goto(`${baseUrl}/#/ledger`)
    await page.reload()
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toBeVisible()
    for (const label of ["原交易", "新交易"]) {
      const row = page.getByText(`${label} · 支出`, { exact: true }).locator("..")
      await expect(row).toContainText("42.00")
      await expect(row).toContainText(dinner.remark)
    }
    const openMerge = page.getByRole("button", { name: "合并去重", exact: true })
    const dialog = page.getByRole("alertdialog", { name: "合并这两笔交易？" })
    await openMerge.click()
    await dialog.getByRole("button", { name: "取消", exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(ledgerRow(dinner.remark)).toHaveCount(2)
    await openMerge.click()
    const [merged] = await Promise.all([
      page.waitForResponse(resolveUrl),
      dialog.getByRole("button", { name: "确认合并", exact: true }).click(),
    ])
    expect(merged.request().postDataJSON()).toEqual(merge)
    expect(merged.status()).toBe(200)
    expect(await merged.json()).toMatchObject({
      ok: true, transaction: { id: original.id, tags: ["手机补记"], amount_cents: dinner.amount_cents },
    })
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toHaveCount(0)
    await expect(ledgerRow(dinner.remark)).toHaveCount(1)
    await expect(ledgerRow(dinner.remark).getByText("#手机补记")).toBeVisible()

    const afterRes = await page.request.get(`${baseUrl}/api/v1/accounts`)
    const afterData = (await afterRes.json()) as { items: Array<{ id: number; balance_cents: number }> }
    const afterAcc = afterData.items.find((a) => a.id === accId)!
    expect(afterAcc.balance_cents).toBe(beforeBalance - 4200)

    // Ignore rule loop: suppress repeated reminders, verify suppression, then restore rule.
    const r3 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 2600, account_id: accId, tags: [], occurred_on: iso, remark: "固定通勤地铁", client_key: "e2e-ign-1" },
    })
    expect(r3.status()).toBe(201)
    const r4 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 2600, account_id: accId, tags: [], occurred_on: iso, remark: "固定通勤地铁", client_key: "e2e-ign-2" },
    })
    expect(r4.status()).toBe(201)
    expect(((await r4.json()) as { suspect_of_id: number | null }).suspect_of_id).toBeTruthy()
    await page.reload()
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toBeVisible()
    const [ignored] = await Promise.all([
      page.waitForResponse("**/api/v1/transactions/*/resolve-duplicate"),
      page.getByRole("button", { name: "不再提醒同类", exact: true }).click(),
    ])
    expect(ignored.request().postDataJSON()).toEqual({ action: "ignore_rule" })
    expect(ignored.status()).toBe(200)
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toHaveCount(0)

    const r5 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 2600, account_id: accId, tags: [], occurred_on: iso, remark: "固定通勤地铁", client_key: "e2e-ign-3" },
    })
    expect(r5.status()).toBe(201)
    expect(((await r5.json()) as { suspect_of_id: number | null }).suspect_of_id).toBeNull()

    await page.goto(`${baseUrl}/#/tools/rules`)
    await expect(page.getByText("备注匹配：固定通勤地铁")).toBeVisible()
    await page.getByRole("button", { name: "恢复提醒" }).first().click()
    await expect(page.getByText("暂无忽略的重复提醒规则")).toBeVisible()

    const r6 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 2600, account_id: accId, tags: [], occurred_on: iso, remark: "固定通勤地铁", client_key: "e2e-ign-4" },
    })
    expect(r6.status()).toBe(201)
    expect(((await r6.json()) as { suspect_of_id: number | null }).suspect_of_id).toBeTruthy()
  })

  test("8a. sync op_id 持久化幂等与 external_source 隔离", async () => {
    const iso = todayLocalISO()
    const accRes = await page.request.get(`${baseUrl}/api/v1/accounts`)
    const accData = (await accRes.json()) as { items: Array<{ id: number; balance_cents: number }> }
    const accId = accData.items[0].id
    const startBalance = accData.items[0].balance_cents

    const opPayload = {
      operations: [{
        op_id: "e2e-op-idempotent-1",
        action: "create",
        client_key: "e2e-sync-ck-1",
        payload: {
          type: "expense",
          amount_cents: 1500,
          account_id: accId,
          tags: [],
          occurred_on: iso,
          remark: "同步幂等咖啡",
          client_key: "e2e-sync-ck-1",
        },
      }],
    }
    const push1 = await page.request.post(`${baseUrl}/api/v1/transactions/sync`, { data: opPayload })
    expect(push1.status()).toBe(200)
    const push2 = await page.request.post(`${baseUrl}/api/v1/transactions/sync`, { data: opPayload })
    expect(push2.status()).toBe(200)
    const push2Body = (await push2.json()) as { results: Array<{ status: string }> }
    expect(["applied", "duplicate_ignored"]).toContain(push2Body.results[0].status)

    const conflictOp = await page.request.post(`${baseUrl}/api/v1/transactions/sync`, {
      data: {
        operations: [{
          ...opPayload.operations[0],
          payload: { ...opPayload.operations[0].payload, amount_cents: 2900 },
        }],
      },
    })
    expect(conflictOp.status()).toBe(200)
    const conflictBody = (await conflictOp.json()) as { results: Array<{ status: string }> }
    expect(conflictBody.results[0].status).toBe("conflict")

    const wx = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 1100, account_id: accId, tags: [], occurred_on: iso, remark: "微信同单号", external_source: "wechat", external_ref: "SAME-ORDER-001" },
    })
    expect(wx.status()).toBe(201)
    const ali = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 1200, account_id: accId, tags: [], occurred_on: iso, remark: "支付宝同单号", external_source: "alipay", external_ref: "SAME-ORDER-001" },
    })
    expect(ali.status()).toBe(201)
    const wxConflict = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 9900, account_id: accId, tags: [], occurred_on: iso, remark: "微信冲突单号", external_source: "wechat", external_ref: "SAME-ORDER-001" },
    })
    expect(wxConflict.status()).toBe(409)

    const endRes = await page.request.get(`${baseUrl}/api/v1/accounts`)
    const endData = (await endRes.json()) as { items: Array<{ id: number; balance_cents: number }> }
    const endAcc = endData.items.find((a) => a.id === accId)!
    expect(endAcc.balance_cents).toBe(startBalance - 1500 - 1100 - 1200)
  })

  test("8b. 退款冲减、不计统计、批量编辑与全历史金额筛选", async () => {
    await page.goto(`${baseUrl}/#/ledger`)
    await page.reload()
    const beforeOv = (await (await page.request.get(`${baseUrl}/api/v1/analytics/overview?period=month&value=${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`)).json()) as { expense_cents: number; income_cents: number }

    // 记一笔 300 元原支出
    await page.getByRole("button", { name: "记一笔" }).and(page.locator(":visible")).click()
    await page.getByLabel("金额（元）").fill("300")
    await page.getByLabel("备注", { exact: true }).fill("退款原单")
    await page.getByRole("button", { name: "保存", exact: true }).click()
    const origRow = ledgerRow("退款原单")
    await expect(origRow).toBeVisible()

    // 从编辑弹窗发起 100 元退款
    await origRow.getByText("退款原单", { exact: true }).click()
    await page.getByRole("button", { name: "发起退款 / 报销" }).click()
    await expect(page.getByRole("heading", { name: "退款 / 报销" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("100")
    await page.getByRole("button", { name: "保存", exact: true }).click()
    await expect(ledgerRow("退款原单 退款").getByText("退款/报销")).toBeVisible()
    await expect(origRow.getByText("已退 ¥100.00")).toBeVisible()

    // 记一笔 200 元不计入收支统计
    await page.getByRole("button", { name: "记一笔" }).and(page.locator(":visible")).click()
    await page.getByLabel("金额（元）").fill("200")
    await page.getByLabel("备注", { exact: true }).fill("垫付不计统计")
    await page.getByRole("dialog", { name: "记一笔" }).getByRole("button", { name: "标签与统计选项" }).click()
    await page.getByRole("switch", { name: "不计入收支统计" }).click()
    await page.getByRole("button", { name: "保存", exact: true }).click()
    const exclRow = ledgerRow("垫付不计统计")
    await expect(exclRow.getByText("不计统计", { exact: true })).toBeVisible()

    const curMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`
    const afterOv = (await (await page.request.get(`${baseUrl}/api/v1/analytics/overview?period=month&value=${curMonth}`)).json()) as { expense_cents: number; income_cents: number }
    expect(afterOv.expense_cents).toBe(beforeOv.expense_cents + 20000)
    expect(afterOv.income_cents).toBe(beforeOv.income_cents)

    // 校验明细行不存在嵌套 button，且隐藏金额能脱敏已退徽章
    expect(await page.locator("button button").count()).toBe(0)
    await page.getByRole("button", { name: "隐藏金额" }).click()
    await expect(page.getByText("已退 ¥100.00")).toHaveCount(0)
    await page.getByRole("button", { name: "显示金额" }).click()
    await expect(page.getByText("已退 ¥100.00")).toBeVisible()

    // 批量编辑追加标签
    const settleCollapse = () => page.evaluate(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const anims = Array.from(document.querySelectorAll(".collapse-grid")).flatMap((el) => el.getAnimations())
      if (anims.length) await Promise.allSettled(anims.map((a) => a.finished))
    })
    await page.getByRole("button", { name: "工具" }).click()
    await page.getByRole("menuitem", { name: "批量选择" }).click()
    await expect(page.getByRole("button", { name: "退出批量" })).toBeVisible()
    for (const [index, row] of [exclRow, origRow].entries()) {
      await page.evaluate(() => window.scrollTo(0, 0))
      await settleCollapse()
      const checkbox = row.getByRole("checkbox", { name: /选择交易/ })
      await expect(checkbox).toBeVisible()
      await checkbox.scrollIntoViewIfNeeded()
      await checkbox.click()
      await expect(checkbox).toBeChecked()
      await expect(page.getByText(`已选 ${index + 1} 笔`)).toBeVisible()
    }
    await settleCollapse()
    await page.getByRole("button", { name: "批量编辑" }).click()
    const batch = page.getByRole("dialog", { name: "批量编辑（2 笔）" })
    await batch.getByLabel("追加标签").fill("批量整理")
    const [updated] = await Promise.all([
      page.waitForResponse("**/api/v1/transactions/batch-update"),
      batch.getByRole("button", { name: "应用修改" }).click(),
    ])
    expect(updated.status()).toBe(200)
    const { ids, base_versions } = updated.request().postDataJSON()
    expect(ids).toHaveLength(2)
    for (const id of ids) expect(base_versions[id]).toEqual(expect.stringMatching(/\S/))
    expect(await updated.json()).toMatchObject({ updated: 2, conflicts: [] })
    await expect(batch).toBeHidden()
    await expect(page.getByText("#批量整理")).toHaveCount(2)

    // 全部时间 + 金额区间筛选
    await page.getByRole("button", { name: /筛选/ }).click()
    await page.getByRole("button", { name: "全部时间" }).click()
    await page.getByRole("button", { name: "金额", exact: true }).click()
    await page.getByLabel("最低金额").fill("250")
    await page.getByRole("button", { name: "应用金额" }).click()
    await expect(page.getByText("退款原单", { exact: true })).toBeVisible()
    await expect(page.getByText("退款原单 退款", { exact: true })).toHaveCount(0)
    await expect(page.getByText("垫付不计统计", { exact: true })).toHaveCount(0)
  })

  test("8c. 账户净资产总览走势、统计内嵌标签分析与明细日历", async () => {
    await page.goto(`${baseUrl}/#/accounts`)
    await page.getByRole("button", { name: /净资产/ }).click()
    const overview = page.getByRole("main")
    await expect(overview.getByRole("heading", { name: "净资产走势" })).toBeVisible()
    for (const name of ["总资产", "总负债", "净资产"]) {
      const metric = overview.getByRole("button", { name, exact: true })
      await metric.click()
      await expect(metric).toHaveAttribute("aria-pressed", "true")
    }
    await expect(overview.getByText("净资产较期初")).toBeVisible()

    await page.goto(`${baseUrl}/#/analytics`)
    await page.getByRole("button", { name: "标签", exact: true }).click()
    await expect(page.getByRole("heading", { name: "标签分析" })).toBeVisible()
    // 标签分析校验退款继承与不计统计口径（300 - 100 = 200，垫付 200 排除）并测试下钻
    const tagLink = page.getByRole("link", { name: /#批量整理/ })
    await expect(tagLink).toBeVisible()
    await expect(tagLink).toContainText("¥200.00")
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(150)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1440, height: 900 })
    await tagLink.click()
    await expect(page).toHaveURL(/#\/ledger\?.*tag=/)
    await expect(page.getByText("退款原单", { exact: true })).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByRole("button", { name: "日历", exact: true }).click()
    await expect(page.getByText(/收支日历/)).toBeVisible()
  })

  test("9. 品牌图标替换与可折叠侧栏导航", async () => {
    const shotDir = process.env.LEDGER_E2E_SHOT_DIR || path.join(tmpDir, "shots")
    fs.mkdirSync(shotDir, { recursive: true })

    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: /品牌与图标/ }).click()
    await page.getByRole("button", { name: "钱包" }).click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(shotDir, "brand-settings.png") })
    await page.getByRole("button", { name: "关闭" }).click()

    await page.getByRole("button", { name: /卡片与导航布局/ }).click()
    await page.getByRole("button", { name: "侧栏", exact: true }).click()
    await page.getByRole("button", { name: "关闭" }).click()
    const rail = page.locator("aside.sky-rail")
    await expect(rail).toBeVisible()
    await expect(rail.getByRole("link", { name: "预算" })).toBeVisible()
    await expect(rail.getByRole("link", { name: "物品药箱" })).toHaveCount(0)
    await expect(rail.getByRole("link", { name: "设置外观" })).toHaveAttribute("aria-current", "page")
    await page.waitForTimeout(260)
    await page.screenshot({ path: path.join(shotDir, "rail-expanded.png") })

    await rail.getByRole("button", { name: "收起侧栏" }).click()
    await expect(page.locator(".rail-collapsed")).toBeVisible()
    await page.waitForTimeout(260)
    const box = await rail.boundingBox()
    expect(box?.width).toBeLessThanOrEqual(74)
    await page.screenshot({ path: path.join(shotDir, "rail-collapsed.png") })

    await rail.getByRole("button", { name: "展开侧栏" }).click()
    await page.reload()
    await expect(page.locator("aside.sky-rail")).toBeVisible()
    expect(await (await page.request.get(`${baseUrl}/api/v1/auth/preferences`)).json()).toMatchObject({
      brand_icon: "wallet",
      nav_mode: "rail",
    })
    await page.goto(`${baseUrl}/#/settings?section=brand`)
    await expect(page.getByRole("button", { name: "恢复默认" })).toBeVisible()
  })
})
