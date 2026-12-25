// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppContext, defaults } from "@/core"
import * as ledgerNative from "@/platform/ledgerNative"
import { AiRecognizeBar } from "./AiRecognizeBar"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.doUnmock("@capacitor/core")
  vi.resetModules()
})

function renderBar(props: { open: boolean; initialText?: string }) {
  const onApply = vi.fn()
  const result = render(
    <AppContext.Provider value={{ prefs: defaults, user: 1, quick: vi.fn(), update: vi.fn(), editTransaction: vi.fn() }}>
      <AiRecognizeBar open={props.open} onOpenChange={vi.fn()} initialText={props.initialText} onApply={onApply} />
    </AppContext.Provider>,
  )
  return { ...result, onApply }
}

it("consumePendingShare returns null on web and android without invoking native plugin", async () => {
  const nativeCall = vi.fn()
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => "android" },
    registerPlugin: () => ({ consumePendingShare: nativeCall }),
  }))
  const mod = await import("@/platform/ledgerNative")
  await expect(mod.consumePendingShare()).resolves.toBeNull()
  expect(nativeCall).not.toHaveBeenCalled()
})

it("consumePendingShare returns sanitized payload on iOS and null when empty or rejected", async () => {
  const nativeCall = vi.fn()
    .mockResolvedValueOnce({ text: "  午饭 28 元  ", created_at: "2026-12-25T12:00:00Z" })
    .mockResolvedValueOnce({ text: "", created_at: "" })
    .mockRejectedValueOnce(new Error("unimplemented"))
  vi.doMock("@capacitor/core", () => ({
    Capacitor: { getPlatform: () => "ios" },
    registerPlugin: () => ({ consumePendingShare: nativeCall }),
  }))
  const mod = await import("@/platform/ledgerNative")
  await expect(mod.consumePendingShare()).resolves.toEqual({ text: "午饭 28 元", created_at: "2026-12-25T12:00:00Z" })
  await expect(mod.consumePendingShare()).resolves.toBeNull()
  await expect(mod.consumePendingShare()).resolves.toBeNull()
})

it("prefills AI input when opened without initialText and never auto-submits", async () => {
  const spy = vi.spyOn(ledgerNative, "consumePendingShare")
    .mockResolvedValue({ text: "打车 45.5 元", created_at: "2026-12-25T12:00:00Z" })
  const { onApply } = renderBar({ open: true })
  const input = await screen.findByPlaceholderText("例如：昨天午饭 28 元") as HTMLInputElement
  await waitFor(() => expect(input.value).toBe("打车 45.5 元"))
  expect(spy).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
})

it("does not consume pending share when closed or when explicit initialText is supplied", () => {
  const spy = vi.spyOn(ledgerNative, "consumePendingShare")
    .mockResolvedValue({ text: "不应覆盖", created_at: "2026-12-25T12:00:00Z" })
  const closed = renderBar({ open: false })
  expect(spy).not.toHaveBeenCalled()
  closed.unmount()

  renderBar({ open: true, initialText: "咖啡 18 元" })
  expect(spy).not.toHaveBeenCalled()
  expect((screen.getByPlaceholderText("例如：昨天午饭 28 元") as HTMLInputElement).value).toBe("咖啡 18 元")
})

it("does not overwrite text the user already typed while consumePendingShare is in flight", async () => {
  let resolveShare!: (value: { text: string; created_at: string } | null) => void
  const spy = vi.spyOn(ledgerNative, "consumePendingShare")
    .mockReturnValue(new Promise((resolve) => { resolveShare = resolve }))
  renderBar({ open: true })
  const input = screen.getByPlaceholderText("例如：昨天午饭 28 元") as HTMLInputElement
  fireEvent.change(input, { target: { value: "手动输入" } })
  resolveShare({ text: "迟到的分享", created_at: "2026-12-25T12:00:00Z" })
  await waitFor(() => expect(spy).toHaveBeenCalledOnce())
  expect(input.value).toBe("手动输入")
})
