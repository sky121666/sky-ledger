// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { TipProvider } from "@/components/ui"
import { client, defaults, monthISO } from "@/core"
import { setOfflineState } from "@/platform/bridge"
import { AuthCardForm } from "./AuthCard"
import { SetupStarterStep } from "./SetupStarterStep"
import { SetupWizard } from "./SetupWizard"
import { readSetupStep, writeSetupStep } from "./api"

afterEach(() => {
  cleanup()
  client.clear()
  localStorage.clear()
  sessionStorage.clear()
  setOfflineState(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function starter(done = vi.fn()) {
  const view = render(<SetupStarterStep onComplete={done} onSkip={vi.fn()} />)
  return { ...view, done }
}

function fillAndSave() {
  fireEvent.change(screen.getByLabelText("初始余额（元）"), { target: { value: "100" } })
  fireEvent.change(screen.getByLabelText("本月预算（可选）"), { target: { value: "3000" } })
  fireEvent.click(screen.getByRole("button", { name: "保存并继续" }))
}

const failure = () => Response.json({ error: { message: "模拟失败" } }, { status: 500 })

it("预算失败重试只写预算，开户一次且金额为整数分", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}))
    .mockResolvedValueOnce(Response.json({ id: 8 })).mockResolvedValueOnce(failure())
  vi.stubGlobal("fetch", fetch)
  const { done } = starter()
  fillAndSave()
  await screen.findByRole("alert")
  fireEvent.click(screen.getByRole("button", { name: "重试预算" }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch.mock.calls.map(([url]) => url.slice(8))).toEqual(["accounts", "budgets/monthly", "budgets/monthly"])
  expect(JSON.parse(String(fetch.mock.calls[0][1].body)).initial_balance_cents).toBe(10000)
  expect(JSON.parse(String(fetch.mock.calls[2][1].body))).toEqual({ month: monthISO(), limit_cents: 300000 })
})

it("开户响应丢失后刷新再试仍携带同一请求标识和账户信息", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: 8 }))
    .mockRejectedValueOnce(new TypeError("连接中断"))
  vi.stubGlobal("fetch", fetch)
  const { unmount, done } = starter()
  fillAndSave()
  await screen.findByRole("alert")
  unmount()
  starter(done)
  fireEvent.click(screen.getByRole("button", { name: "重试建账" }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  const [first, retry] = fetch.mock.calls.map(([, req]) => req)
  const key = new Headers(first.headers).get("Idempotency-Key")
  expect(key).toBeTruthy()
  expect(new Headers(retry.headers).get("Idempotency-Key")).toBe(key)
  expect(retry.body).toBe(first.body)
  expect(fetch.mock.calls.map(([url]) => url.slice(8))).toEqual(["accounts", "accounts", "budgets/monthly"])
})

it("预算未确认时刷新后可以稍后设置，不再发起写入", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: 8 })).mockResolvedValueOnce(failure())
  vi.stubGlobal("fetch", fetch)
  const { unmount, done } = starter()
  fillAndSave()
  expect((await screen.findByRole("alert")).textContent).toContain("模拟失败")
  unmount()
  starter(done)
  expect(screen.getByText("已创建账户「常用储蓄卡」")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "预算稍后设置" }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(done.mock.calls[0][0].join("")).not.toContain("已设置")
})

it("改名失败重试只重发偏好设置，预算不填时直接略过", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(defaults))
    .mockResolvedValueOnce(Response.json({ id: 8 })).mockResolvedValueOnce(Response.json(defaults)).mockResolvedValueOnce(failure())
  vi.stubGlobal("fetch", fetch)
  const { done } = starter()
  fireEvent.change(screen.getByLabelText("账本名称"), { target: { value: "我的账本" } })
  fireEvent.click(screen.getByRole("button", { name: "保存并继续" }))
  await screen.findByRole("alert")
  fireEvent.click(screen.getByRole("button", { name: "重试改名" }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch.mock.calls.map(([url]) => url.slice(8))).toEqual(["accounts", ...Array(4).fill("auth/preferences")])
})

it("完成页提供记账与导入两个直接入口", () => {
  const finish = vi.fn()
  render(<TipProvider><SetupWizard step="done" onFinish={finish} onStepChange={vi.fn()} /></TipProvider>)
  fireEvent.click(screen.getByRole("button", { name: "记一笔" }))
  fireEvent.click(screen.getByRole("button", { name: "导入我的账单" }))
  expect(finish.mock.calls).toEqual([["#/ledger?action=quick"], ["#/ledger?action=import"]])
})

it("跳过建账后刷新完成页仍能回到首个账户引导", () => {
  const step = vi.fn()
  const finish = vi.fn()
  const first = render(<TipProvider><SetupWizard step="starter" onFinish={finish} onStepChange={step} /></TipProvider>)
  fireEvent.click(screen.getByRole("button", { name: "先跳过" }))
  first.unmount()
  render(<TipProvider><SetupWizard step="done" onFinish={finish} onStepChange={step} /></TipProvider>)
  fireEvent.click(screen.getByRole("button", { name: "创建首个账户" }))
  expect(step.mock.calls).toEqual([["done"], ["starter"]])
  expect(finish).not.toHaveBeenCalled()
})

it("无法持久化重试标识时不提交开户，保留输入和退出入口", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("quota", "QuotaExceededError") })
  const skip = vi.fn()
  render(<SetupStarterStep onComplete={vi.fn()} onSkip={skip} />)
  fillAndSave()
  expect((await screen.findByRole("alert")).textContent).toContain("无法保存建账进度")
  expect(screen.getByDisplayValue("100")).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "先跳过" }))
  expect(skip).toHaveBeenCalledOnce()
})

it("建账步骤持久化在 localStorage，清空 sessionStorage 后仍保留，且完成页含部署自检", () => {
  writeSetupStep("starter")
  sessionStorage.clear()
  expect(readSetupStep()).toBe("starter")
  writeSetupStep(null)
  expect(readSetupStep()).toBeNull()

  render(
    <TipProvider>
      <SetupWizard
        step="done"
        dbDriver="postgres"
        encryptionEnabled={false}
        jwtSecretPersistent={false}
        secureTransport={false}
        onFinish={vi.fn()}
        onStepChange={vi.fn()}
      />
    </TipProvider>,
  )
  expect(screen.getByText("部署自检")).toBeTruthy()
  expect(screen.getByText(/未持久化/)).toBeTruthy()
  expect(screen.getByText(/LEDGER_ENCRYPTION_KEY/)).toBeTruthy()
})

it("密码超过 72 字节时在前端直接给出明确提示", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  render(<AuthCardForm initialized={false} />)
  const longPwd = "密".repeat(25)
  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "admin" } })
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: longPwd } })
  fireEvent.change(screen.getByLabelText("确认密码"), { target: { value: longPwd } })
  fireEvent.click(screen.getByRole("button", { name: "创建账本" }))
  expect((await screen.findByRole("alert")).textContent).toContain("72 字节")
  expect(fetch).not.toHaveBeenCalled()
})
