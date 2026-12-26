// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { AppContext, defaults, notify } from "@/core"
import { HelpTip, SegmentedControl } from "@/components/ui"
import { BayerDitherBackdrop } from "./BayerDitherBackdrop"
import { EntityIcon } from "./EntityIcon"
import { MoneyText } from "./MoneyText"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("MoneyText 双轨滚轮仅把新数字放入 textContent，旧数字留在 data-prev", () => {
  const wrap = (val: number) => (
    <AppContext.Provider value={{ prefs: { ...defaults, hide_amounts: false }, user: 1, update: vi.fn(), quick: vi.fn() }}>
      <MoneyText value={val} big />
    </AppContext.Provider>
  )
  const { container, rerender } = render(wrap(1248000))
  expect(container.textContent).toBe("¥12,480.00")
  rerender(wrap(1260850))
  expect(container.textContent).toBe("¥12,608.50")
  const wheels = Array.from(container.querySelectorAll<HTMLElement>(".digit-wheel"))
  expect(wheels.map((el) => [el.dataset.prev, el.textContent])).toEqual([
    ["4", "6"],
    ["8", "0"],
    ["0", "8"],
    ["0", "5"],
  ])
  expect(wheels.every((el) => el.classList.contains("is-up"))).toBe(true)
})

it("HelpTip 点击展开说明气泡并带可读 aria-label", () => {
  render(<HelpTip label="密钥说明">请离线备份加密密钥</HelpTip>)
  expect(screen.queryByText("请离线备份加密密钥")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "密钥说明" }))
  expect(screen.getByText("请离线备份加密密钥")).toBeTruthy()
})

it("BayerDitherBackdrop 渲染为纯装饰性 canvas", () => {
  const { container } = render(<BayerDitherBackdrop variant="auth" />)
  const canvas = container.querySelector("canvas")
  expect(canvas).toBeTruthy()
  expect(canvas?.getAttribute("aria-hidden")).toBe("true")
  expect(canvas?.dataset.ditherVariant).toBe("auth")
})

it("notify 将英文网络错误归一化为中文 error toast 且支持 id 去重", () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "e1")
  const success = vi.spyOn(toast, "success").mockImplementation(() => "s1")
  notify("Load failed")
  expect(error).toHaveBeenCalledWith("网络连接失败，请稍后重试")
  expect(success).not.toHaveBeenCalled()
  notify("离线状态下设置仅暂存本机", { id: "prefs-sync-offline" })
  expect(error).toHaveBeenCalledWith("离线状态下设置仅暂存本机", { id: "prefs-sync-offline" })
})

it("EntityIcon 依据账户/语义 hint 赋予对应宝石色且无 hint 时回退原分类色调", () => {
  const { container } = render(
    <>
      <EntityIcon name="wallet" hint="支付宝" />
      <EntityIcon name="wallet" hint="微信零钱" />
      <EntityIcon name="credit-card" hint="招行信用卡" />
      <EntityIcon name="utensils" />
    </>,
  )
  const tints = Array.from(container.querySelectorAll<HTMLElement>(".entity-icon")).map((el) =>
    el.style.getPropertyValue("--icon-tint"),
  )
  expect(tints).toEqual(["var(--tone-blue)", "var(--tone-emerald)", "var(--tone-rose)", "var(--tone-amber)"])
})

it("SegmentedControl 计数徽章使用语义变量底色", () => {
  render(
    <SegmentedControl<"a" | "b"> value="a" onChange={vi.fn()} items={{ a: "全部", b: "支出" }} counts={{ a: 3, b: 1 }} />,
  )
  const badge = screen.getByText("3")
  expect(badge.className).toContain("bg-[var(--edge)]")
  expect(badge.className).not.toContain("bg-black/5")
})
