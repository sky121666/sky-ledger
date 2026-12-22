import { spawn, type ChildProcess } from "node:child_process"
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
const pgDsn = process.env.LEDGER_E2E_POSTGRES_DSN?.trim()
if (!pgDsn && (pgDsn !== undefined || process.env.LEDGER_E2E_REQUIRE_POSTGRES === "true")) {
  throw new Error("LEDGER_E2E_POSTGRES_DSN is required for PostgreSQL E2E")
}
const dbDriver = pgDsn ? "postgres" : "sqlite"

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

async function waitForHealth(baseUrl: string, proc: ChildProcess, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(`${dbDriver} E2E server exited before becoming healthy`)
    }
    const res = await fetch(`${baseUrl}/api/v1/health`, { signal: AbortSignal.timeout(1500) }).catch(() => undefined)
    if (res?.ok) {
      const { db_driver } = await res.json()
      if (db_driver !== dbDriver) throw new Error(`E2E health check expected ${dbDriver}, got ${db_driver}`)
      return
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`server did not become healthy at ${baseUrl}`)
}

async function build(tmpDir: string, name: string, source: string) {
  const proc = spawn(resolveGoBin(), ["build", "-o", path.join(tmpDir, name), source], {
    cwd: backendDir,
    stdio: "inherit",
  })
  await new Promise<void>((resolve, reject) => {
    proc.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`go build failed: ${code}`))))
    proc.on("error", reject)
  })
}

// 每个 worker 只构建一次，账本按测试或整组流程独立启动。
export const test = base.extend<{}, { serverDir: string }>({
  serverDir: [async ({}, use) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-ledger-e2e-"))
    try {
      await build(tmpDir, "sky-ledger-server", "./cmd/server")
      if (pgDsn) await build(tmpDir, "sky-ledger-e2e-postgres", "../e2e/postgres.go")
      await use(tmpDir)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }, { scope: "worker" }],
})

export async function startLedger(tmpDir: string) {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const bin = pgDsn ? "sky-ledger-e2e-postgres" : "sky-ledger-server"
  const proc = spawn(path.join(tmpDir, bin), [], {
    env: {
      ...process.env,
      LEDGER_PORT: String(port),
      LEDGER_MODE: "release",
      LEDGER_DB_DRIVER: dbDriver,
      LEDGER_DB_DSN: "",
      LEDGER_DB_PATH: path.join(tmpDir, `${randomUUID()}.db`),
      LEDGER_WEB_DIST: webDist,
      LEDGER_JWT_SECRET: "e2e-fixed-secret-0123456789abcdef0123456789abcdef",
      LEDGER_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      LEDGER_REQUIRE_PRODUCTION_SECURITY: "true",
    },
    stdio: ["pipe", "ignore", pgDsn ? "inherit" : "ignore"],
  })
  const exited = new Promise<number | null>((resolve) => {
    proc.once("error", () => resolve(1))
    proc.once("close", resolve)
  })
  const stop = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM")
    // Allow the PostgreSQL supervisor to stop the server and drop its database.
    const timer = setTimeout(() => proc.kill("SIGKILL"), pgDsn ? 15_000 : 3000)
    try {
      const code = await exited
      if (pgDsn && code !== 0) throw new Error("PostgreSQL E2E server or database cleanup failed")
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    await waitForHealth(baseUrl, proc)
    return { baseUrl, dbDriver, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
