// @vitest-environment jsdom
import { Capacitor } from "@capacitor/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as bridge from "./bridge"
import * as fileExport from "./fileExport"
import { getPlatformCapabilities, getPlatformKind, initSafeAreaInsets, platform } from "./platformBridge"

afterEach(() => {
  vi.restoreAllMocks()
  delete window.mygo
  delete window.__SKY_LOCAL_API__
  for (const side of ["top", "right", "bottom", "left"]) {
    document.documentElement.style.removeProperty(`--safe-area-inset-${side}`)
  }
})

describe("platformBridge", () => {
  it("Web 环境下默认关闭原生能力并识别为 web", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false)
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("web")

    expect(platform.kind).toBe("web")
    expect(platform.isDesktop()).toBe(false)
    expect(platform.isMobile()).toBe(false)
    expect(platform.isNative()).toBe(false)
    expect(platform.capabilities).toEqual({
      localCore: false,
      biometricLock: false,
      widgetSync: false,
      quickShortcut: false,
      paymentInbox: false,
      nativeSaveFile: false,
      titlebarOverlay: false,
      customKeypadDefault: false,
    })
  })

  it("MyGo 桌面端带本地核心时启用 localCore / widgetSync / quickShortcut / titlebarOverlay", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false)
    window.mygo = { platform: "darwin", call: vi.fn(), on: vi.fn(() => () => undefined) }
    window.__SKY_LOCAL_API__ = "http://127.0.0.1:43210"

    expect(getPlatformKind()).toBe("desktop")
    expect(platform.isDesktop()).toBe(true)
    expect(platform.isNative()).toBe(true)
    expect(platform.isLocalCoreMode()).toBe(true)
    expect(getPlatformCapabilities()).toEqual({
      localCore: true,
      biometricLock: false,
      widgetSync: true,
      quickShortcut: true,
      paymentInbox: false,
      nativeSaveFile: false,
      titlebarOverlay: true,
      customKeypadDefault: false,
    })
  })

  it("Android 原生端启用 paymentInbox、biometricLock、nativeSaveFile 与 customKeypadDefault", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true)
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android")

    expect(platform.kind).toBe("android")
    expect(platform.capabilities).toMatchObject({
      localCore: false,
      biometricLock: true,
      widgetSync: true,
      quickShortcut: true,
      paymentInbox: true,
      nativeSaveFile: true,
      titlebarOverlay: false,
      customKeypadDefault: true,
    })
  })

  it("MyGo 移动端 (iOS / Android) 返回正确平台而非 desktop", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false)
    window.mygo = { platform: "ios", call: vi.fn(), on: vi.fn(() => () => undefined) }
    expect(getPlatformKind()).toBe("ios")
    expect(platform.isDesktop()).toBe(false)
    expect(platform.isMobile()).toBe(true)
    expect(platform.isNative()).toBe(true)

    window.mygo = { platform: "android", call: vi.fn(), on: vi.fn(() => () => undefined) }
    expect(getPlatformKind()).toBe("android")
    expect(platform.isDesktop()).toBe(false)
    expect(platform.isMobile()).toBe(true)
    expect(getPlatformCapabilities().paymentInbox).toBe(true)
  })

  it("initSafeAreaInsets 在 MyGo 移动端启动与尺寸变更时写入 CSS 安全区变量", async () => {
    const call = vi.fn(async (method: string) =>
      method === "Mobile.SafeArea" ? { top: 44, right: 0, bottom: 34, left: 0 } : undefined,
    )
    window.mygo = { platform: "android", call, on: vi.fn(() => () => undefined) }
    const stop = initSafeAreaInsets()
    await vi.waitFor(() => expect(document.documentElement.style.getPropertyValue("--safe-area-inset-top")).toBe("44px"))
    expect(document.documentElement.style.getPropertyValue("--safe-area-inset-bottom")).toBe("34px")
    expect(document.documentElement.style.getPropertyValue("--safe-area-inset-left")).toBe("0px")
    expect(document.documentElement.style.getPropertyValue("--safe-area-inset-right")).toBe("0px")

    window.dispatchEvent(new Event("resize"))
    window.dispatchEvent(new Event("orientationchange"))
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(3))
    stop()
  })

  it("统一方法委托至 bridge 与 fileExport", () => {
    expect(platform.api).toBe(bridge.api)
    expect(platform.request).toBe(bridge.request)
    expect(platform.download).toBe(bridge.download)
    expect(platform.saveExport).toBe(fileExport.saveExport)
    expect(platform.saveDownload).toBe(fileExport.saveDownload)
    expect(platform.unlock).toBe(bridge.unlock)
    expect(platform.syncWidgetBundle).toBe(bridge.syncWidgetBundle)
  })
})
