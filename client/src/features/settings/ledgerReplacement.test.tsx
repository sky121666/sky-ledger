// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { client } from "@/core"
import { SetupWizard } from "@/features/identity"
import { getActiveSyncUser, setActiveSyncUser, setOfflineState } from "@/platform/bridge"
import * as store from "@/platform/offlineStore"
import * as queue from "@/platform/syncQueue"
import { isReplacingLedger, writeLedger } from "@/platform/syncGate"
import type { OutboxItem } from "@/types/api"
import { DataBackupCard } from "./DataBackupCard"

afterEach(() => {
  cleanup()
  client.clear()
  queue.clearSyncMemory()
  setActiveSyncUser(0)
  setOfflineState(false)
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function fixture(setup = false) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }))
  vi.stubGlobal("fetch", fetch)
  const reload = vi.fn()
  vi.stubGlobal("location", { reload })
  const list = vi.spyOn(store, "listOutbox").mockResolvedValue([])
  const clear = vi.spyOn(store, "clearScopeSnapshots").mockResolvedValue()
  const dismiss = vi.spyOn(toast, "dismiss")
  const step = vi.fn()
  client.setQueryData(["status"], { authenticated: true, user: { id: 8 } })
  client.setQueryData(["accounts"], { items: [{ id: 1 }] })
  setActiveSyncUser(setup ? 0 : 8)
  render(
    <TipProvider>
      <ConfirmProvider>
        {setup ? <SetupWizard step="starter" onStepChange={step} onFinish={vi.fn()} /> : <DataBackupCard />}
      </ConfirmProvider>
    </TipProvider>,
  )
  return { fetch, list, clear, dismiss, reload, step }
}

function chooseFile(setup = false) {
  const file = new File([JSON.stringify({ format: "sky-ledger-v2", schema_version: 1 })], "sky.json")
  if (setup) fireEvent.click(screen.getByRole("button", { name: "导入备份" }))
  fireEvent.change(screen.getByLabelText(setup ? "选择备份文件" : "选择备份"), { target: { files: [file] } })
  if (setup) fireEvent.click(screen.getByRole("button", { name: "恢复并继续" }))
}

const reset = () => fireEvent.click(screen.getByRole("button", { name: "清空账务" }))
const queued = (status: OutboxItem["status"]) => [{ status, op_id: "pending-1" } as OutboxItem]

it.each(["pending", "conflict", "error"] as const)("本机 %s 操作阻止清空，不删除本机数据", async (status) => {
  const { list, fetch, clear } = fixture()
  list.mockResolvedValue(queued(status))
  reset()
  expect((await screen.findByRole("alert")).textContent).toContain("请先在同步状态中处理")
  expect(screen.queryByRole("alertdialog")).toBeNull()
  expect(list).toHaveBeenCalledWith("web:8")
  expect(fetch).not.toHaveBeenCalled()
  expect(clear).not.toHaveBeenCalled()
})

it("确认弹窗打开后其他页面入队，恢复前再次检查持久队列", async () => {
  const { list, fetch, clear } = fixture()
  chooseFile()
  expect((await screen.findByRole("alertdialog")).textContent).toContain("请先同步其他设备")
  list.mockResolvedValue(queued("pending"))
  fireEvent.click(screen.getByRole("button", { name: "替换并恢复" }))
  expect((await screen.findByRole("alert")).textContent).toContain("待同步")
  expect(list.mock.calls).toEqual([["web:8"], ["web:8"]])
  expect(fetch).not.toHaveBeenCalled()
  expect(clear).not.toHaveBeenCalled()
})

it("初始化未挂载同步循环时按登录用户检查，读失败保留跳过入口", async () => {
  const { list, fetch, step } = fixture(true)
  list.mockRejectedValue(new store.OfflineStorageError(null))
  chooseFile(true)
  expect((await screen.findByRole("alert")).textContent).toContain("无法核对")
  expect(list).toHaveBeenCalledWith("web:8")
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "先跳过" }))
  expect(step).toHaveBeenCalledWith("done")
})

it("旧版尚未迁移的本机记录阻止恢复且保留原始内容", async () => {
  const { fetch } = fixture()
  localStorage.setItem("ledger::8:old", "original")
  chooseFile()
  expect((await screen.findByRole("alert")).textContent).toContain("待同步")
  expect(localStorage.getItem("ledger::8:old")).toBe("original")
  expect(fetch).not.toHaveBeenCalled()
})

it("确认期间本机开始同步，不提交清空", async () => {
  const { fetch } = fixture()
  reset()
  await screen.findByRole("alertdialog")
  const state = queue.getSyncStatus()
  vi.spyOn(queue, "getSyncStatus").mockReturnValue({ ...state, syncing: true })
  fireEvent.click(screen.getByRole("button", { name: "确认清空" }))
  expect((await screen.findByRole("alert")).textContent).toContain("正在同步")
  expect(fetch).not.toHaveBeenCalled()
})

it("同页表单写入尚未结束时无法覆盖账本", async () => {
  const { fetch } = fixture()
  reset()
  await screen.findByRole("alertdialog")
  let finish!: () => void
  const writing = writeLedger(() => new Promise<void>((resolve) => { finish = resolve }))
  try {
    fireEvent.click(screen.getByRole("button", { name: "确认清空" }))
    expect((await screen.findByRole("alert")).textContent).toContain("尚未完成")
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    finish()
    await writing
  }
})

it.each(["清空", "恢复"])("%s 期间保护同页写入，成功后清理缓存并停用旧回执", async (action) => {
  const { fetch, list, clear, dismiss, reload } = fixture()
  const checks: boolean[] = []
  list.mockImplementation(async () => { checks.push(isReplacingLedger()); return [] })
  fetch.mockImplementation(async () => {
    checks.push(isReplacingLedger())
    return Response.json({ ok: true })
  })
  if (action === "清空") reset()
  else chooseFile()
  fireEvent.click(await screen.findByRole("button", { name: action === "清空" ? "确认清空" : "替换并恢复" }))
  await waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(checks).toEqual([false, true, true])
  expect(isReplacingLedger()).toBe(false)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/v1/backup/" + (action === "清空" ? "clear-data" : "restore")])
  expect(client.getQueryData(["accounts"])).toBeUndefined()
  expect(client.getQueryData(["status"])).toBeTruthy()
  expect(clear).toHaveBeenCalledWith("web:8")
  expect(getActiveSyncUser()).toBe(0)
  expect(dismiss).toHaveBeenCalled()
})

it("服务端成功但本地快照清理失败时提示刷新，不再展示重复提交入口", async () => {
  const { clear, fetch } = fixture()
  clear.mockRejectedValue(new store.OfflineStorageError(null))
  reset()
  fireEvent.click(await screen.findByRole("button", { name: "确认清空" }))
  expect((await screen.findByRole("alert")).textContent).toContain("账本已更新")
  expect(screen.queryByRole("button", { name: "清空账务" })).toBeNull()
  expect(fetch).toHaveBeenCalledOnce()
})

it("导出返回 413 就地显示后端原因，不下载也不显示成功", async () => {
  const { fetch } = fixture()
  const success = vi.spyOn(toast, "success")
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  fetch.mockResolvedValueOnce(Response.json({ error: { message: "备份文件过大" } }, { status: 413 }))
  fireEvent.click(screen.getByRole("button", { name: "导出备份" }))
  expect((await screen.findByRole("alert")).textContent).toContain("备份文件过大")
  expect(click).not.toHaveBeenCalled()
  expect(success).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "导出备份" }).hasAttribute("disabled")).toBe(false)
})

it("本地备份超出 128 MiB 在读取前拒绝，等于上限仍能进入确认", async () => {
  const { fetch, list } = fixture()
  const file = new File(["{}"], "backup.json")
  const read = vi.spyOn(file, "text").mockResolvedValue('{"format":"sky-ledger-v2","schema_version":1}')
  const size = vi.spyOn(file, "size", "get").mockReturnValue((128 << 20) + 1)
  const choose = () => fireEvent.change(screen.getByLabelText("选择备份"), { target: { files: [file] } })
  choose()
  expect((await screen.findByRole("alert")).textContent).toContain("128 MiB")
  expect(read).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
  size.mockReturnValue(128 << 20)
  choose()
  await screen.findByRole("alertdialog")
  expect(read).toHaveBeenCalledOnce()
  expect(fetch).not.toHaveBeenCalled()
})

it("导出成功后才提示已开始下载，保留原始备份文件", async () => {
  const { fetch } = fixture()
  const success = vi.spyOn(toast, "success")
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  const create = vi.fn((_body: Blob) => "blob:backup")
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = create
    static revokeObjectURL = vi.fn()
  })
  const raw = '{"id":9007199254740993}'
  fetch.mockResolvedValueOnce(new Response(raw))
  fireEvent.click(screen.getByRole("button", { name: "导出备份" }))
  await waitFor(() => expect(click).toHaveBeenCalledOnce())
  expect(await create.mock.calls[0][0].text()).toBe(raw)
  expect(success).toHaveBeenCalledWith("已开始下载备份")
  expect(screen.queryByRole("alert")).toBeNull()
})
