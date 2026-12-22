import { cleanup, screen } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, vi } from "vitest"
import { client } from "@/core"
import { setActiveSyncUser } from "@/platform/bridge"

const plugin = vi.hoisted(() => ({ saveFile: vi.fn(), printPage: vi.fn() }))
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "ios" },
  registerPlugin: (name: string) => name === "LedgerWidget" ? plugin : {},
}))

const backup = '{"id":9007199254740993,"remark":"早茶"}'
const data = (body: BodyInit, type = "application/json") => new Response(body, { headers: { "Content-Type": type + "; charset=utf-8" } })
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name })
const fetcher = vi.fn()
const click = vi.fn()

beforeEach(() => {
  setActiveSyncUser(8)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:unused"
    static revokeObjectURL = vi.fn()
  })
  vi.stubGlobal("fetch", fetcher)
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(click)
  vi.spyOn(toast, "success")
})

afterEach(() => {
  cleanup()
  client.clear()
  setActiveSyncUser(0)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

export { backup, button, click, data, fetcher, plugin }
