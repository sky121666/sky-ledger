import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { test as base } from "@playwright/test"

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

export function todayLocalISO(): string {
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

// 每个 worker 只构建一次，账本按测试或整组流程独立启动。
export const test = base.extend<{}, { serverDir: string }>({
  serverDir: [async ({}, use) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-ledger-e2e-"))
    try {
      const serverBin = path.join(tmpDir, "sky-ledger-server")
      const buildProc = spawn(resolveGoBin(), ["build", "-o", serverBin, "./cmd/server"], {
        cwd: backendDir,
        stdio: "inherit",
      })
      await new Promise<void>((resolve, reject) => {
        buildProc.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`go build failed: ${code}`))))
        buildProc.on("error", reject)
      })
      await use(tmpDir)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }, { scope: "worker" }],
})

export async function startLedger(tmpDir: string, pgDsn = "") {
  const dbDriver = pgDsn ? "postgres" : "sqlite"
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const proc = spawn(path.join(tmpDir, "sky-ledger-server"), [], {
    env: {
      ...process.env,
      LEDGER_PORT: String(port),
      LEDGER_MODE: "release",
      LEDGER_DB_DRIVER: dbDriver,
      LEDGER_DB_DSN: pgDsn,
      LEDGER_DB_PATH: path.join(tmpDir, `${randomUUID()}.db`),
      LEDGER_WEB_DIST: webDist,
      LEDGER_JWT_SECRET: "e2e-fixed-secret-0123456789abcdef0123456789abcdef",
      LEDGER_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      LEDGER_REQUIRE_PRODUCTION_SECURITY: "true",
    },
    stdio: "pipe",
  })
  const stop = async () => {
    if (proc.exitCode !== null || proc.signalCode !== null) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => proc.kill("SIGKILL"), 3000)
      proc.once("exit", () => { clearTimeout(timer); resolve() })
      proc.kill("SIGTERM")
    })
  }
  try {
    await waitForHealth(baseUrl)
    return { baseUrl, dbDriver, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
