// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { BudgetTrack, MoneyText, RingGauge, StepCapsules } from "./components/bento"
import { Button, EmptyState, TipProvider, useDelayedFlag } from "./components/ui"
import { defaultPreferences } from "./core"
import { Identity } from "./features/identity"
import { applyThemeDom, clearBootSession, readBootAuth, readBootPrefs, writeBootAuth, writeBootPrefs } from "./lib/bootCache"

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.dataset.theme = "stone"
  document.documentElement.dataset.accent = "emerald"
  document.documentElement.dataset.dark = "false"
  delete document.documentElement.dataset.switching
  document.documentElement.style.colorScheme = ""
  for (const key of ["--accent", "--accent-soft", "--accent-ink", "--on"]) document.documentElement.style.removeProperty(key)
  vi.useRealTimers()
})

it("Button loading 状态禁用并保留原文字宽度", () => {
  render(<Button loading>保存</Button>)
  const btn = screen.getByRole("button", { name: "保存" })
  expect(btn.hasAttribute("disabled")).toBe(true)
  expect(btn.getAttribute("aria-busy")).toBe("true")
  const ghostLabel = btn.querySelector(".invisible")
  expect(ghostLabel?.textContent).toBe("保存")
  expect(btn.querySelector("svg.animate-spin")).not.toBeNull()
})

it("EmptyState no-results 播报 status，all-done 不渲染多余交互", () => {
  const { rerender } = render(
    <EmptyState kind="no-results" title="没有匹配的交易" description="可调整筛选条件" />,
  )
  const status = screen.getByRole("status")
  expect(status.getAttribute("aria-live")).toBe("polite")
  expect(status.textContent).toContain("没有匹配的交易")

  rerender(<EmptyState kind="all-done" title="待买清单已买齐" />)
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.queryByRole("button")).toBeNull()
  expect(screen.getByText("待买清单已买齐")).not.toBeNull()
})

function DelayProbe({ active }: { active: boolean }) {
  const visible = useDelayedFlag(active, 260, 420)
  return <div data-testid="probe">{visible ? "shown" : "hidden"}</div>
}

it("useDelayedFlag 短延迟不闪烁，出现后至少维持最小显示时长", () => {
  vi.useFakeTimers()
  const { rerender } = render(<DelayProbe active={true} />)
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  act(() => {
    vi.advanceTimersByTime(150)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  rerender(<DelayProbe active={false} />)
  act(() => {
    vi.advanceTimersByTime(300)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")

  rerender(<DelayProbe active={true} />)
  act(() => {
    vi.advanceTimersByTime(260)
  })
  expect(screen.getByTestId("probe").textContent).toBe("shown")

  rerender(<DelayProbe active={false} />)
  act(() => {
    vi.advanceTimersByTime(200)
  })
  expect(screen.getByTestId("probe").textContent).toBe("shown")

  act(() => {
    vi.advanceTimersByTime(250)
  })
  expect(screen.getByTestId("probe").textContent).toBe("hidden")
})

it("bootCache 读写校验偏好与认证缓存，退出时保留 initialized", () => {
  writeBootPrefs({ ...defaultPreferences, theme: "zinc", color_mode: "dark" })
  expect(readBootPrefs()).toEqual({ ...defaultPreferences, theme: "zinc", color_mode: "dark" })

  localStorage.setItem("sky_prefs_v2", "{bad-json")
  expect(readBootPrefs()).toBeUndefined()
  localStorage.setItem("sky_prefs_v2", JSON.stringify({ color_mode: "dark" }))
  expect(readBootPrefs()).toBeUndefined()

  const user = { id: 1, username: "sky", display_name: "Sky", created_at: "2026-01-01T00:00:00Z" }
  writeBootAuth({ initialized: true, authenticated: true, user })
  expect(readBootAuth()).toEqual({ initialized: true, authenticated: true, user })

  clearBootSession()
  expect(readBootAuth()).toEqual({ initialized: true, authenticated: false, user: null })

  localStorage.setItem("sky_auth_v2", JSON.stringify({ initialized: true, authenticated: true, user: null }))
  expect(readBootAuth()).toBeUndefined()
})

it("Identity 登录态支持深色切换持久化与密码显隐", () => {
  render(
    <TipProvider>
      <Identity initialized={true} />
    </TipProvider>,
  )

  fireEvent.click(screen.getByRole("button", { name: "切换深色" }))
  expect(document.documentElement.dataset.dark).toBe("true")
  expect(readBootPrefs()?.color_mode).toBe("dark")
  expect(screen.getByRole("button", { name: "切换浅色" })).not.toBeNull()

  const pwdInput = screen.getByLabelText("密码") as HTMLInputElement
  expect(pwdInput.type).toBe("password")
  fireEvent.click(screen.getByRole("button", { name: "显示密码" }))
  expect(pwdInput.type).toBe("text")
  expect(screen.getByRole("button", { name: "隐藏密码" })).not.toBeNull()
})

it("Identity 首次初始化确认密码不一致时显示行内错误", () => {
  render(
    <TipProvider>
      <Identity initialized={false} />
    </TipProvider>,
  )

  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "sky" } })
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: "secret123" } })
  fireEvent.change(screen.getByLabelText("确认密码"), { target: { value: "secret456" } })
  fireEvent.click(screen.getByRole("button", { name: "创建账本" }))

  const alert = screen.getByRole("alert")
  expect(alert.textContent).toContain("两次输入的密码不一致")
})

it("applyThemeDom 原子切换主题并在下一帧解除 switching", () => {
  let rafCb: FrameRequestCallback | undefined
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    rafCb = cb
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  try {
    applyThemeDom({ theme: "zinc", accent: "indigo", dark: true, title: "账本" })
    const root = document.documentElement
    expect(root.dataset.switching).toBe("true")
    expect(root.dataset.theme).toBe("zinc")
    expect(root.dataset.accent).toBe("indigo")
    expect(root.dataset.dark).toBe("true")
    expect(document.title).toBe("账本")

    act(() => {
      rafCb?.(16)
    })
    expect(root.dataset.switching).toBeUndefined()

    applyThemeDom({ theme: "stone", accent: "#2563eb", dark: false, title: "账本" })
    expect([root.style.getPropertyValue("--accent"), root.style.getPropertyValue("--on"), root.style.getPropertyValue("--accent-ink")]).toEqual(["#2563eb", "#ffffff", "#2563eb"])
    expect(root.style.getPropertyValue("--accent-soft")).toContain("rgba(37, 99, 235, 0.11)")
    applyThemeDom({ theme: "stone", accent: "#121238", dark: true, title: "账本" })
    expect(root.style.getPropertyValue("--accent")).not.toBe("#121238")
    expect(root.style.getPropertyValue("--accent-ink")).not.toBe("#121238")
    expect(root.style.getPropertyValue("--accent-soft")).toContain("0.16")
    applyThemeDom({ theme: "stone", accent: "emerald", dark: false, title: "账本" })
    expect(["--accent", "--on", "--accent-ink", "--accent-soft"].map((k) => root.style.getPropertyValue(k))).toEqual(["", "", "", ""])
  } finally {
    vi.unstubAllGlobals()
  }
})

it("RingGauge 渲染进度圆环与内圈时间刻度线，StepCapsules 渲染离散期数", () => {
  const { container } = render(
    <>
      <RingGauge percent={68} pacePercent={61} label="68%" sub="已用" />
      <StepCapsules total={12} completed={4} highlightNext />
    </>,
  )
  const circles = container.querySelectorAll("svg circle")
  expect(circles.length).toBe(2)
  expect(container.querySelectorAll("svg line").length).toBe(1)
  expect(screen.getByText("68%")).not.toBeNull()
  expect(screen.getByText("已用")).not.toBeNull()
  expect(container.querySelectorAll('[data-step-capsule="true"]').length).toBe(12)
})

it("MoneyText 首屏无滚动，变动时滚动更新位；BudgetTrack 展示明确中文语义", () => {
  const { container, rerender } = render(<MoneyText value={1469155} big />)
  expect(container.textContent).toBe("¥14,691.55")
  expect(container.querySelector(".digit-wheel")).toBeNull()

  rerender(<MoneyText value={1469255} big />)
  expect(container.textContent).toBe("¥14,692.55")
  expect(container.querySelector(".digit-wheel.is-up")).not.toBeNull()

  rerender(
    <BudgetTrack
      data={{ remaining_cents: 345332, spent_cents: 754668, limit_cents: 1100000, usage_percent: 68, status: "normal" }}
      progress={61}
    />,
  )
  expect(screen.getByText("剩余可用")).not.toBeNull()
  expect(screen.getByText(/已花/)).not.toBeNull()
  expect(screen.getByText(/总额/)).not.toBeNull()
  expect(screen.getByText("月进度 61%")).not.toBeNull()
})

it("默认外观跟随系统", () => {
  expect(defaultPreferences.color_mode).toBe("system")
})
