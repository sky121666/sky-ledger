import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import zlib from "node:zlib"
import { expect, test, type BrowserContext, type Page } from "@playwright/test"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, "..", "..")
const backendDir = path.join(repoRoot, "backend")
const webDist = path.join(repoRoot, "client", "dist")

function resolveGoBin(): string {
  if (process.env.GO_BIN) return process.env.GO_BIN
  for (const candidate of ["/opt/homebrew/bin/go", "/usr/local/go/bin/go", "/usr/bin/go"]) {
    if (fs.existsSync(candidate)) return candidate
  }
  return "go"
}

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

function todayLocalISO(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      s.close((err) => (err ? reject(err) : resolve(port)))
    })
    s.on("error", reject)
  })
}

async function waitForHealth(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/health`)
      if (res.ok) return
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`server did not become healthy at ${baseUrl}`)
}

test.describe.serial("sky账本 V2 核心端到端流程", () => {
  let tmpDir = ""
  let baseUrl = ""
  let mockAIUrl = ""
  let dbDriver = "sqlite"
  let serverProc: ChildProcess | undefined
  let mockAIServer: http.Server | undefined
  let context: BrowserContext | undefined
  let page: Page
  let backupPath = ""
  let lastVisionImage: { mime: string; bytes: number } | null = null

  test.beforeAll(async ({ browser }) => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-ledger-e2e-"))
    const serverBin = path.join(tmpDir, "sky-ledger-server")
    const buildProc = spawn(resolveGoBin(), ["build", "-o", serverBin, "./cmd/server"], {
      cwd: backendDir,
      stdio: "inherit",
    })
    await new Promise<void>((resolve, reject) => {
      buildProc.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`go build failed: ${code}`))))
      buildProc.on("error", reject)
    })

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

    const pgDsn = process.env.LEDGER_E2E_POSTGRES_DSN?.trim() || ""
    dbDriver = pgDsn ? "postgres" : "sqlite"
    const port = await getFreePort()
    baseUrl = `http://127.0.0.1:${port}`
    serverProc = spawn(serverBin, [], {
      env: {
        ...process.env,
        LEDGER_PORT: String(port),
        LEDGER_MODE: "release",
        LEDGER_DB_DRIVER: dbDriver,
        ...(pgDsn
          ? { LEDGER_DB_DSN: pgDsn }
          : { LEDGER_DB_PATH: path.join(tmpDir, "e2e.db") }),
        LEDGER_WEB_DIST: webDist,
        LEDGER_JWT_SECRET: "e2e-fixed-secret-0123456789abcdef0123456789abcdef",
        LEDGER_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        LEDGER_REQUIRE_PRODUCTION_SECURITY: "true",
      },
      stdio: "pipe",
    })
    await waitForHealth(baseUrl)
    context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
    page = await context.newPage()
  })

  test.afterAll(async () => {
    if (context) await context.close()
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill("SIGTERM")
      await new Promise<void>((resolve) => {
        serverProc!.once("exit", () => resolve())
        setTimeout(() => { serverProc?.kill("SIGKILL"); resolve() }, 3000)
      })
    }
    if (mockAIServer) await new Promise<void>((resolve) => mockAIServer!.close(() => resolve()))
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  test("1. 首次安装 3 步引导向导", async () => {
    const healthRes = await page.request.get(`${baseUrl}/api/v1/health`)
    const health = (await healthRes.json()) as { db_driver: string; schema_version: number; encryption_enabled: boolean }
    expect(health.db_driver).toBe(dbDriver)
    expect(health.schema_version).toBe(6)
    expect(health.encryption_enabled).toBe(true)

    await page.goto(baseUrl)
    await expect(page.getByText(dbDriver === "postgres" ? "PostgreSQL" : "SQLite").filter({ visible: true }).first()).toBeVisible()
    await page.getByLabel("用户名").fill("Sky")
    await page.getByLabel("密码", { exact: true }).fill("Secret12345")
    await page.getByLabel("确认密码").fill("Secret12345")
    await page.getByRole("button", { name: "创建账本" }).click()

    await expect(page.getByRole("heading", { name: "初始化账本" })).toBeVisible()
    await expect(page.getByText("密钥已加密")).toBeVisible()
    await page.getByLabel("账户名称").fill("招行储蓄卡")
    await page.getByLabel("初始余额（元）").fill("1000")
    await page.getByLabel("本月预算（可选）").fill("500")
    await page.getByRole("button", { name: "保存并继续" }).click()

    await expect(page.getByRole("heading", { name: "安装完成" })).toBeVisible()
    await expect(page.getByText("已创建账户「招行储蓄卡」")).toBeVisible()
    await page.getByRole("button", { name: "进入工作台" }).click()

    await expect(page.getByText("招行储蓄卡").first()).toBeVisible()
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
    await page.reload()
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
  })

  test("2. 登出与登录闭环（含错误密码提示）", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "账号与安全" }).click()
    await expect(page.getByText("已加密")).toBeVisible()
    await page.getByRole("button", { name: "退出登录" }).click()

    await expect(page.getByRole("button", { name: "登录" })).toBeVisible()
    await page.getByLabel("密码", { exact: true }).fill("wrong-pass")
    await page.getByRole("button", { name: "登录" }).click()
    await expect(page.getByRole("alert")).toBeVisible()

    await page.getByLabel("密码", { exact: true }).fill("Secret12345")
    await page.getByRole("button", { name: "登录" }).click()
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("招行储蓄卡").first()).toBeVisible()
  })

  test("3. 核心记账、预算超支、编辑与删除回滚", async () => {
    await page.goto(`${baseUrl}/#/ledger`)
    await page.keyboard.press("n")
    await expect(page.getByRole("heading", { name: "记一笔" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("600")
    await page.getByLabel("备注").fill("大额测试")
    await page.getByRole("button", { name: "保存" }).click()

    await expect(page.getByText("大额测试")).toBeVisible()
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥400.00").first()).toBeVisible()
    await expect(page.getByText(/超支|120%/).first()).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByText("大额测试").click()
    await expect(page.getByRole("heading", { name: "编辑交易" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("300")
    await page.getByRole("button", { name: "保存" }).click()

    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥700.00").first()).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByText("大额测试").click()
    await page.getByRole("button", { name: "删除交易" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "删除" }).click()

    await expect(page.getByText("大额测试")).toHaveCount(0)
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("¥1,000.00").first()).toBeVisible()
  })

  test("3a. 手机端记一笔主路径保持紧凑", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByRole("button", { name: "记一笔" }).locator(":visible").click()
    await expect(page.getByRole("heading", { name: "记一笔" })).toBeVisible()
    const amount = page.getByLabel("金额（元）")
    await expect(amount).toHaveAttribute("inputmode", "decimal")
    await expect(amount).not.toBeFocused()
    await amount.fill("12")
    await page.getByRole("button", { name: "输入算式" }).click()
    await page.getByRole("button", { name: "插入加号" }).click()
    await expect(amount).toHaveValue("12+")
    await expect(page.getByRole("button", { name: "更多设置" })).toBeVisible()
    await page.getByRole("button", { name: "更多设置" }).click()
    await expect(page.getByLabel("备注")).toBeVisible()
    await page.getByRole("button", { name: "关闭" }).click()

    await page.goto(`${baseUrl}/#/accounts`)
    await page.getByRole("button", { name: "新增账户" }).locator(":visible").click()
    await expect(page.getByRole("heading", { name: "新增账户" })).toBeVisible()
    await expect(page.getByLabel("名称")).not.toBeFocused()
    await page.getByRole("button", { name: "关闭" }).click()
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test("4. 账单 CSV 预检与导入", async () => {
    const today = new Date()
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
    const csvPath = path.join(tmpDir, "import.csv")
    fs.writeFileSync(
      csvPath,
      `type,amount_cents,occurred_on,remark\nexpense,2500,${iso},CSV午餐\nexpense,1500,${iso},CSV咖啡\n`,
      "utf8",
    )
    await page.goto(`${baseUrl}/#/ledger`)
    await page.getByRole("button", { name: "工具" }).click()
    await page.getByRole("menuitem", { name: "导入 / 导出 CSV" }).click()
    await expect(page.getByRole("heading", { name: "导入与导出" })).toBeVisible()
    await page.locator('input[type="file"]').setInputFiles(csvPath)
    const confirmBtn = page.getByRole("button", { name: /确认导入 \(2 笔\)/ })
    await expect(confirmBtn).toBeEnabled()
    await confirmBtn.click()
    await expect(page.getByText("CSV午餐")).toBeVisible()
    await expect(page.getByText("CSV咖啡")).toBeVisible()
  })

  test("5. AI 服务商获取模型、保存与探测", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "AI 快记" }).click()
    await page.getByRole("button", { name: "新增" }).click()
    await expect(page.getByRole("heading", { name: "新增服务商" })).toBeVisible()

    await page.getByLabel("名称").fill("MockAI")
    await page.getByLabel("服务地址").fill(mockAIUrl)
    await page.getByLabel("密钥").fill("sk-e2e-mock-1234")
    await page.getByRole("switch", { name: "默认服务商" }).click()
    await page.getByRole("switch", { name: "允许发送账单内容" }).click()
    await page.getByRole("switch", { name: "允许访问本机或内网地址" }).click()
    await page.getByRole("button", { name: "获取" }).click()

    await expect(page.getByText("服务商返回 1 个文本模型")).toBeVisible()
    await expect(page.locator('input[name="model"]')).toHaveValue("mock-chat-v1")
    await page.getByRole("button", { name: "保存" }).click()

    await expect(page.getByText("MockAI")).toBeVisible()
    await page.getByRole("button", { name: "探测" }).click()
    await expect(page.getByText(/^\d+\s*ms$/)).toBeVisible()
  })

  test("5a. AI 小票图片识别、预览回填与入账", async () => {
    const highResPng = makeHighResPNG(1800, 1200)
    expect(highResPng.length).toBeGreaterThan(200 * 1024)
    lastVisionImage = null
    await page.goto(`${baseUrl}/#/ledger`)
    await page.keyboard.press("n")
    await page.getByRole("button", { name: "AI 一句话 / 小票识别" }).click()
    await page.getByLabel("上传小票", { exact: true }).setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: highResPng,
    })
    await expect(page.locator('img[alt="小票预览"]')).toBeVisible()
    await expect(page.getByText("receipt.png")).toBeVisible()
    await page.getByRole("button", { name: "识别", exact: true }).click()

    await expect(page.getByText("AI 视觉")).toBeVisible()
    expect(lastVisionImage).not.toBeNull()
    expect(lastVisionImage!.mime).toBe("image/jpeg")
    expect(lastVisionImage!.bytes).toBeGreaterThan(1000)
    expect(lastVisionImage!.bytes).toBeLessThanOrEqual(1536 * 1024)
    expect(lastVisionImage!.bytes).toBeLessThan(highResPng.length)
    await expect(page.getByText("山姆会员店 · 牛肉卷")).toBeVisible()
    await expect(page.getByText("¥45.80")).toBeVisible()
    await expect(page.getByText(`餐饮 · ${todayLocalISO()}`)).toBeVisible()
    await expect(page.getByText("#小票识别")).toBeVisible()

    await page.getByRole("button", { name: "回填" }).click()
    await page.getByRole("button", { name: "保存" }).click()
    await expect(page.getByText("山姆会员店 · 牛肉卷")).toBeVisible()
    await expect(page.getByText("#小票识别")).toBeVisible()
  })

  test("6. 数据备份导出、清空与恢复后可继续记账", async () => {
    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "数据与备份" }).click()
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "导出备份" }).click(),
    ])
    backupPath = path.join(tmpDir, "backup.json")
    await download.saveAs(backupPath)
    expect(fs.statSync(backupPath).size).toBeGreaterThan(200)

    await page.getByRole("button", { name: "清空账务" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "确认清空" }).click()
    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByText("本月还没有记账")).toBeVisible()

    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "数据与备份" }).click()
    await page.getByLabel("选择备份").setInputFiles(backupPath)
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("alertdialog").getByRole("button", { name: "替换并恢复" }).click(),
    ])
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()

    await page.goto(`${baseUrl}/#/ledger`)
    await expect(page.getByText("CSV午餐")).toBeVisible()
    await page.keyboard.press("n")
    await page.getByLabel("金额（元）").fill("10")
    await page.getByLabel("备注").fill("恢复后记账")
    await page.getByRole("button", { name: "保存" }).click()
    await expect(page.getByText("恢复后记账")).toBeVisible()
  })

  test("7. 后端断联冷启动缓存、离线暂存待同步与恢复自动同步", async () => {
    await page.goto(`${baseUrl}/#/`)
    await expect(page.getByText("招行储蓄卡").first()).toBeVisible()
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
    await page.getByLabel("备注").fill("离线咖啡")
    await page.getByRole("button", { name: "保存" }).click()

    await expect(page.getByText("离线咖啡")).toBeVisible()
    await expect(page.getByText("待同步")).toBeVisible()
    await expect(page.getByRole("button", { name: /同步状态/ })).toBeVisible()

    await page.unroute("**/api/v1/**", blockApi)
    await page.evaluate(() => window.dispatchEvent(new Event("online")))
    await expect(page.getByText("待同步")).toHaveCount(0)
    await page.reload()
    await expect(page.getByText("离线咖啡")).toBeVisible()
  })

  test("8. 跨端疑似重复检测与合并去重", async () => {
    const today = new Date()
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
    const accRes = await page.request.get(`${baseUrl}/api/v1/accounts`)
    const accData = (await accRes.json()) as { items: Array<{ id: number; balance_cents: number }> }
    const accId = accData.items[0].id
    const beforeBalance = accData.items[0].balance_cents

    const r1 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 4200, account_id: accId, tags: [], occurred_on: iso, remark: "跨端重复晚餐", client_key: "e2e-dup-1" },
    })
    expect(r1.status()).toBe(201)
    const r2 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 4200, account_id: accId, tags: ["手机补记"], occurred_on: iso, remark: "跨端重复晚餐", client_key: "e2e-dup-2" },
    })
    expect(r2.status()).toBe(201)
    const dupTx = (await r2.json()) as { suspect_of_id: number | null }
    expect(dupTx.suspect_of_id).toBeTruthy()

    await page.goto(`${baseUrl}/#/ledger`)
    await page.reload()
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toBeVisible()
    await page.getByRole("button", { name: "合并去重" }).first().click()
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toHaveCount(0)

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
    await page.getByRole("button", { name: "不再提醒同类" }).first().click()
    await expect(page.getByText(/发现 \d+ 笔疑似重复记账/)).toHaveCount(0)

    const r5 = await page.request.post(`${baseUrl}/api/v1/transactions`, {
      data: { type: "expense", amount_cents: 2600, account_id: accId, tags: [], occurred_on: iso, remark: "固定通勤地铁", client_key: "e2e-ign-3" },
    })
    expect(r5.status()).toBe(201)
    expect(((await r5.json()) as { suspect_of_id: number | null }).suspect_of_id).toBeNull()

    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "数据与备份" }).click()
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
    const today = new Date()
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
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
    await page.getByLabel("备注").fill("退款原单")
    await page.getByRole("button", { name: "保存" }).click()
    await expect(page.getByText("退款原单")).toBeVisible()

    // 从编辑弹窗发起 100 元退款
    await page.getByText("退款原单").click()
    await page.getByRole("button", { name: "发起退款 / 报销" }).click()
    await expect(page.getByRole("heading", { name: "退款 / 报销" })).toBeVisible()
    await page.getByLabel("金额（元）").fill("100")
    await page.getByRole("button", { name: "保存" }).click()
    await expect(page.getByText("退款/报销").first()).toBeVisible()
    await expect(page.getByText("已退 ¥100.00")).toBeVisible()

    // 记一笔 200 元不计入收支统计
    await page.getByRole("button", { name: "记一笔" }).and(page.locator(":visible")).click()
    await page.getByLabel("金额（元）").fill("200")
    await page.getByLabel("备注").fill("垫付不计统计")
    await page.getByRole("switch", { name: "不计入收支统计" }).click()
    await page.getByRole("button", { name: "保存" }).click()
    await expect(page.getByText("不计统计").first()).toBeVisible()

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
    const origRow = page.getByText("退款原单", { exact: true }).locator("xpath=ancestor::div[@role='button' and contains(@class,'group')][1]")
    await origRow.hover()
    await origRow.getByRole("checkbox", { name: "选择交易" }).click()
    const exclRow = page.getByText("垫付不计统计", { exact: true }).locator("xpath=ancestor::div[@role='button' and contains(@class,'group')][1]")
    await exclRow.hover()
    await exclRow.getByRole("checkbox", { name: "选择交易" }).click()
    await page.getByRole("button", { name: "批量编辑" }).click()
    await expect(page.getByRole("heading", { name: "批量编辑（2 笔）" })).toBeVisible()
    await page.getByLabel("追加标签").fill("批量整理")
    await page.getByRole("button", { name: "应用修改" }).click()
    await expect(page.getByText("#批量整理")).toHaveCount(2)

    // 全部时间 + 金额区间筛选
    await page.getByRole("button", { name: "全部时间" }).click()
    await page.getByRole("button", { name: /筛选/ }).click()
    await page.getByRole("button", { name: "金额", exact: true }).click()
    await page.getByLabel("最低金额").fill("250")
    await page.getByRole("button", { name: "应用金额" }).click()
    await expect(page.getByText("退款原单", { exact: true })).toBeVisible()
    await expect(page.getByText("退款原单 退款", { exact: true })).toHaveCount(0)
    await expect(page.getByText("垫付不计统计", { exact: true })).toHaveCount(0)
  })

  test("8c. 净资产历史趋势、标签消费分析与日历收支视图", async () => {
    await page.goto(`${baseUrl}/#/analytics`)
    await expect(page.getByRole("heading", { name: "净资产走势" })).toBeVisible()
    await expect(page.getByRole("heading", { name: "标签分析" })).toBeVisible()
    await expect(page.getByRole("heading", { name: "收支日历" })).toBeVisible()

    // 切换净资产三态指标
    await page.getByRole("button", { name: "总资产", exact: true }).click()
    await page.getByRole("button", { name: "总负债", exact: true }).click()
    await page.getByRole("button", { name: "净资产", exact: true }).click()
    await expect(page.getByText("净资产较期初")).toBeVisible()

    // 标签分析校验退款继承与不计统计口径（300 - 100 = 200，垫付 200 排除）并测试下钻
    const tagLink = page.getByRole("link", { name: /#批量整理/ })
    await expect(tagLink).toBeVisible()
    await expect(tagLink).toContainText("¥200.00")
    await tagLink.click()
    await expect(page).toHaveURL(/#\/ledger\?.*tag=/)
    await expect(page.getByText("退款原单", { exact: true })).toBeVisible()

    // 返回统计页验证收支日历点击选中、当日明细入口及 390x844 无横向溢出
    await page.goto(`${baseUrl}/#/analytics`)
    const todayCell = page.locator('button[aria-current="date"]')
    await expect(todayCell).toBeVisible()
    await todayCell.click()
    await expect(page.getByRole("link", { name: "查看当日明细" })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(150)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test("9. 品牌图标替换与可折叠侧栏导航", async () => {
    const shotDir = process.env.LEDGER_E2E_SHOT_DIR || path.join(tmpDir, "shots")
    fs.mkdirSync(shotDir, { recursive: true })

    await page.goto(`${baseUrl}/#/settings`)
    await page.getByRole("button", { name: "外观与显示" }).click()
    await page.getByRole("button", { name: "选择品牌图标" }).click()
    await page.getByRole("button", { name: "钱包" }).click()
    await expect(page.getByRole("button", { name: "选择品牌图标" })).toContainText("钱包")
    await page.getByRole("button", { name: "选择品牌图标" }).click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(shotDir, "brand-settings.png") })
    await page.keyboard.press("Escape")

    await page.getByRole("button", { name: "侧栏", exact: true }).click()
    const rail = page.locator("aside.sky-rail")
    await expect(rail).toBeVisible()
    await expect(rail.getByRole("link", { name: "负债借贷" })).toBeVisible()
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
    await expect(page.getByRole("button", { name: "选择品牌图标" })).toContainText("钱包")
  })
})
