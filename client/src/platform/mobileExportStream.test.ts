// @vitest-environment jsdom
import { backup, click, data, fetcher, plugin } from "@/test/mobileExport"
import { expect, it, vi } from "vitest"
import { download } from "./bridge"
import * as offline from "./offlineStore"

const exportBackup = () => download("backup/export", "sky-ledger.json")

it.each([undefined, { status: "pending" }, { status: "unknown" }])("无有效终态回执 %j 时拒绝报成功", async (receipt) => {
  fetcher.mockResolvedValueOnce(data(backup))
  plugin.saveFile.mockResolvedValueOnce(receipt)
  await expect(exportBackup()).rejects.toThrow()
  expect(click).not.toHaveBeenCalled()
})

it.each([
  [200, "text/html", "<html>登录</html>"],
  [206, "application/json", "{\"id\":"],
  [200, "application/json", ""],
] as const)("拦截状态 %i、类型 %s 的异常备份内容 %s", async (status, type, raw) => {
  fetcher.mockResolvedValueOnce(new Response(raw, { status, headers: { "Content-Type": type } }))
  plugin.saveFile.mockResolvedValueOnce({ status: "saved" })
  await expect(exportBackup()).rejects.toThrow()
  expect(plugin.saveFile).not.toHaveBeenCalled()
})

const block = 512 * 1024
it.each([block, 2 * block, 2 * block + 3])("按顺序分块并逐块等待回执，完整导出 %i 字节", async (size) => {
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 13) % 253)
  const response = data(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 7))
      controller.enqueue(bytes.subarray(7))
      controller.close()
    },
  }))
  fetcher.mockResolvedValueOnce(response)
  const readAll = vi.spyOn(response, "blob")
  let pending = 0
  plugin.saveFile.mockImplementation(async (call) => {
    expect(++pending).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 1))
    pending--
    return { status: call.final === false ? "pending" : "saved" }
  })
  await exportBackup()
  expect(readAll).not.toHaveBeenCalled()
  const parts = plugin.saveFile.mock.calls.map(([args]) => args)
  expect(parts).toHaveLength(Math.ceil(size / block))
  if (size === block) expect(parts[0]).not.toHaveProperty("id")
  else {
    expect(parts[0].id).toMatch(/^[a-f0-9]{32}$/)
    parts.forEach((p, index) => expect(p).toMatchObject({ id: parts[0].id, index, final: index === parts.length - 1 }))
  }
  const raw = parts.map((p) => Buffer.from(p.base64, "base64"))
  expect(raw.every((b) => b.length <= block && b.length > 0)).toBe(true)
  expect(Buffer.concat(raw).equals(bytes)).toBe(true)
})

it.each(["失败", "提前成功", "账本被替换"])("分块中途%s时停止并清理相同 id 的临时文件", async (reason) => {
  const generation = vi.spyOn(offline, "snapshotGeneration").mockReturnValue(0)
  fetcher.mockResolvedValueOnce(data(new Uint8Array(block * 3)))
  plugin.saveFile.mockImplementationOnce(async () => {
    if (reason === "失败") throw Error("空间不足")
    if (reason === "账本被替换") generation.mockReturnValue(1)
    return { status: reason === "提前成功" ? "saved" : "pending" }
  }).mockResolvedValueOnce({ status: "cancelled" })
  await expect(exportBackup()).rejects.toThrow()
  expect(plugin.saveFile).toHaveBeenCalledTimes(2)
  expect(plugin.saveFile.mock.calls[1][0]).toMatchObject({ abort: true, base64: "", id: plugin.saveFile.mock.calls[0][0].id })
  expect(click).not.toHaveBeenCalled()
})

it("网络中断时终止分片，不提交截断的备份，清理失败不掩盖原始错误", async () => {
  let stream!: ReadableStreamDefaultController<Uint8Array>
  fetcher.mockResolvedValueOnce(data(new ReadableStream({
    start(controller) {
      stream = controller
      controller.enqueue(new Uint8Array(block + 10))
    },
  })))
  plugin.saveFile.mockImplementationOnce(async () => {
    stream.error(Error("连接中断"))
    return { status: "pending" }
  }).mockRejectedValueOnce(Error("清理失败"))
  await expect(exportBackup()).rejects.toThrow("连接中断")
  expect(plugin.saveFile.mock.calls[0][0]).toMatchObject({ final: false })
  expect(plugin.saveFile.mock.calls[1][0]).toMatchObject({ abort: true })
  expect(plugin.saveFile).toHaveBeenCalledTimes(2)
})
