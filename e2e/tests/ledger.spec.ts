import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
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
  let serverProc: ChildProcess | undefined
  let mockAIServer: http.Server | undefined
  let context: BrowserContext | undefined
  let page: Page
  let backupPath = ""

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
        res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: "not found" }))
    })
    await new Promise<void>((resolve) => mockAIServer!.listen(0, "127.0.0.1", resolve))
    const aiAddr = mockAIServer.address()
    const aiPort = typeof aiAddr === "object" && aiAddr ? aiAddr.port : 0
    mockAIUrl = `http://127.0.0.1:${aiPort}/v1`

    const port = await getFreePort()
    baseUrl = `http://127.0.0.1:${port}`
    serverProc = spawn(serverBin, [], {
      env: {
        ...process.env,
        LEDGER_PORT: String(port),
        LEDGER_MODE: "release",
        LEDGER_DB_DRIVER: "sqlite",
        LEDGER_DB_PATH: path.join(tmpDir, "e2e.db"),
        LEDGER_WEB_DIST: webDist,
        LEDGER_JWT_SECRET: "e2e-fixed-secret-0123456789abcdef0123456789abcdef",
        LEDGER_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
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
    await page.goto(baseUrl)
    await expect(page.getByText("SQLite").filter({ visible: true }).first()).toBeVisible()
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
})
