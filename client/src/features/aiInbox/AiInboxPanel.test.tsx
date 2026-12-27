// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { client } from "@/core"
import * as bridge from "@/platform/bridge"
import * as sync from "@/platform/syncQueue"
import { AiInboxPanel, enqueueAiText, useAiInbox } from "./index"

const baseDraft = {
  type: "expense" as const,
  occurred_on: "2026-06-01",
  suggested_category_id: 3,
  suggested_account_id: 7,
  suggested_tags: [],
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("AiInboxPanel 30 秒极速核对流", () => {
  it("支持方向键切换焦点、Enter 快捷确认入账并自动推进，以及 Esc/Backspace 跳过", async () => {
    client.setQueryData(["accounts"], { items: [{ id: 7, name: "招商储蓄卡", type: "bank", is_archived: false }] })
    vi.spyOn(bridge, "api").mockImplementation(async (_, __, body) => {
      const text = (body as { text: string }).text
      const amount = text.includes("咖啡") ? 2800 : text.includes("地铁") ? 600 : 4500
      return { source: "ai", draft: { ...baseDraft, amount_cents: amount, remark: text } }
    })
    const save = vi.spyOn(sync, "saveTransactionOfflineAware").mockResolvedValue({})

    enqueueAiText(31, "午餐")
    enqueueAiText(31, "地铁")
    enqueueAiText(31, "咖啡")

    const { result } = renderHook(() => useAiInbox(31))
    await waitFor(() => expect(result.current.readyCount).toBe(3))

    const { container } = render(<AiInboxPanel user={31} onReview={vi.fn()} />)
    expect(screen.getByText("待核对 3 笔")).toBeTruthy()
    expect(screen.getByText("一键全部确认")).toBeTruthy()

    const activeText = () => container.querySelector("[data-active='true']")?.textContent ?? ""
    expect(activeText()).toContain("咖啡")

    fireEvent.keyDown(window, { key: "ArrowDown" })
    expect(activeText()).toContain("地铁")

    fireEvent.keyDown(window, { key: "Enter" })
    await waitFor(() => expect(result.current.readyCount).toBe(2))
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].body).toMatchObject({ amount_cents: 600, remark: "地铁" })
    expect(screen.getByText("待核对 2 笔")).toBeTruthy()
    expect(activeText()).toContain("午餐")

    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => expect(result.current.readyCount).toBe(1))
    expect(activeText()).toContain("咖啡")

    fireEvent.keyDown(window, { key: "Backspace" })
    await waitFor(() => expect(result.current.readyCount).toBe(0))
  })

  it("焦点在输入框内时不劫持快捷键", async () => {
    client.setQueryData(["accounts"], { items: [{ id: 7, name: "招商储蓄卡", type: "bank", is_archived: false }] })
    vi.spyOn(bridge, "api").mockResolvedValue({
      source: "ai",
      draft: { ...baseDraft, amount_cents: 1800, remark: "奶茶" },
    })
    const save = vi.spyOn(sync, "saveTransactionOfflineAware").mockResolvedValue({})

    enqueueAiText(32, "奶茶")
    const { result } = renderHook(() => useAiInbox(32))
    await waitFor(() => expect(result.current.readyCount).toBe(1))

    render(
      <div>
        <input aria-label="外部输入" />
        <AiInboxPanel user={32} onReview={vi.fn()} />
      </div>,
    )

    const input = screen.getByLabelText("外部输入")
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.keyDown(input, { key: "Escape" })
    fireEvent.keyDown(input, { key: "Backspace" })

    expect(save).not.toHaveBeenCalled()
    expect(result.current.readyCount).toBe(1)
  })
})
