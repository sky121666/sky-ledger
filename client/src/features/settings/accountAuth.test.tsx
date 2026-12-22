// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, expect, it, vi } from "vitest"
import { client, defaults } from "@/core"
import { submitAuth } from "@/features/identity/api"
import * as boot from "@/lib/bootCache"
import * as bridge from "@/platform/bridge"
import { AccountSecurityCard } from "./AccountSecurityCard"
import { logout } from "./api"

const user = { id: 1, username: "test", display_name: "测试", created_at: "" }
const signedIn = { initialized: true, authenticated: true, user }
const environment = { db_driver: "postgres", encryption_enabled: true }
const credentials = { username: "test", password: "example" }

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

function mockAuth(status?: unknown) {
  vi.spyOn(boot, "prefetchPrimaryRoutes").mockReturnValue(() => {})
  vi.spyOn(toast, "success").mockReturnValue("test")
  return vi.spyOn(bridge, "api").mockImplementation(async path => {
    if (path === "auth/login") return { user, token: "test" }
    if (path === "auth/preferences") return defaults
    if (path === "auth/status") {
      if (!status) throw Error("服务暂不可用")
      return status
    }
    return {}
  })
}

function showCard() {
  render(<QueryClientProvider client={client}><AccountSecurityCard /></QueryClientProvider>)
}

it("管理员退出只保留公开运行信息，明确提示已退出，密码重登后仍显示正确环境", async () => {
  mockAuth({ ...signedIn, ...environment })
  client.setQueryData(["status"], { ...signedIn, ...environment })
  await logout()
  expect.soft(toast.success).toHaveBeenCalledWith("已退出登录")
  expect.soft(client.getQueryData(["status"])).toEqual({ initialized: true, authenticated: false, user: null, ...environment })
  await submitAuth(true, credentials)
  showCard()
  expect.soft(screen.queryByText("PostgreSQL")).toBeTruthy()
  expect(screen.queryByText("已加密")).toBeTruthy()
})

it("密码登录后从当前服务器补齐缺失的运行信息，不沿用缺字段的登录响应", async () => {
  mockAuth({ ...signedIn, ...environment })
  client.setQueryData(["status"], { initialized: true, authenticated: false, user: null })
  await submitAuth(true, credentials)
  showCard()
  expect(await screen.findByText("PostgreSQL")).toBeTruthy()
  expect(screen.getByText("已加密")).toBeTruthy()
})

it("未能补齐状态时仍可登录，不把未知环境断言为 SQLite 或明文保存", async () => {
  mockAuth()
  await submitAuth(true, credentials)
  expect(client.getQueryData(["status"])).toMatchObject(signedIn)
  showCard()
  expect(document.body.textContent).not.toMatch(/SQLite|未加密|已加密|明文保存/)
  expect(screen.getByText("数据库未知")).toBeTruthy()
  expect(screen.getByText("加密状态未知")).toBeTruthy()
})

it("明确返回 SQLite 和 false 时仍显示未加密警告", () => {
  client.setQueryData(["status"], { ...signedIn, db_driver: "sqlite", encryption_enabled: false })
  showCard()
  expect(screen.getByText("SQLite")).toBeTruthy()
  expect(screen.getByText("未加密")).toBeTruthy()
  expect(screen.getByText(/明文保存/)).toBeTruthy()
})
