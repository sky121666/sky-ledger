// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { api, setActiveSyncUser, setOfflineState } from "./bridge"
import { forgetPrincipal, verifyPrincipal } from "./bookSession"
import { clearScopeSnapshots, deleteSnapshot, getSnapshot, putSnapshot, resetMemoryOfflineStore } from "./offlineStore"

const path = "auth/preferences"
const visible = { hide_amounts: false }
const hidden = { hide_amounts: true, brand_title: "服务端确认值" }
let db: ReturnType<typeof stubOfflineDatabase>

beforeEach(() => {
  db = stubOfflineDatabase()
  verifyPrincipal(1)
  setActiveSyncUser(1)
})

afterEach(() => {
  forgetPrincipal()
  setActiveSyncUser(0)
  setOfflineState(false)
  resetMemoryOfflineStore()
  vi.unstubAllGlobals()
})

it("保存隐藏成功后，先发的偏好 GET 迟到也不能覆盖离线快照", async () => {
  let release!: (response: Response) => void
  vi.stubGlobal("fetch", vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve }))
    .mockResolvedValueOnce(Response.json(hidden))
    .mockRejectedValue(new TypeError("offline")))
  const pending = api(path)
  await api(path, "PUT", { hide_amounts: true })
  release(Response.json(visible))
  await expect(pending).rejects.toThrow("偏好已更新")
  expect(await api(path)).toEqual(hidden)
  resetMemoryOfflineStore()
  expect(await api(path)).toEqual(hidden)
})

it("偏好 PUT 在同编号重新登录后返回，不准更新新会话的快照", async () => {
  let release!: (response: Response) => void
  vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { release = resolve }))
  const pending = api(path, "PUT", visible)
  verifyPrincipal(1, undefined, true)
  await putSnapshot("web:1", path, hidden)
  release(Response.json(visible))
  await expect(pending).rejects.toThrow("已切换")
  expect(await getSnapshot("web:1", path)).toEqual(hidden)
})

it.each(["保存隐藏", "清空账本", "删除快照"])("偏好冷读时%s，迟到的 IndexedDB 结果不得恢复可见值", async action => {
  await putSnapshot("web:1", path, visible)
  resetMemoryOfflineStore()
  db.failNext = "hold"
  const cold = getSnapshot("web:1", path)
  await vi.waitFor(() => expect(db.resume).toBeTypeOf("function"))
  const change = action === "清空账本" ? clearScopeSnapshots("web:1")
    : action === "删除快照" ? deleteSnapshot("web:1", path) : putSnapshot("web:1", path, hidden)
  db.resume!()
  await change
  const expected = action === "保存隐藏" ? hidden : undefined
  expect(await cold).toEqual(expected)
  expect(await getSnapshot("web:1", path)).toEqual(expected)
})
