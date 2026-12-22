import { assertSession, mobile, sessionVersion } from "./bookSession"
import { ledgerPlugin, type SaveStatus } from "./ledgerNative"

const blockSize = 512 * 1024
const fileLimit = 128 * 1024 * 1024

// 保留最后一块直到读到 EOF，避免网络中断时将截断的备份交给系统。
async function* blocks(source: Response | Blob) {
  // 附件已完成字节数校验，直接切片，兼容未提供 Blob.stream() 的环境。
  if (!("body" in source)) {
    if (source.size > fileLimit) throw Error("移动端单个导出文件不能超过 128 MiB")
    for (let start = 0; start < source.size; start += blockSize) {
      const slice = source.slice(start, start + blockSize)
      yield { bytes: new Uint8Array(await slice.arrayBuffer()), final: start + slice.size === source.size }
    }
    return
  }
  if (!source.body) throw Error("无法读取导出文件，请重试")
  const reader = source.body.getReader()
  const buffer = new Uint8Array(blockSize)
  let filled = 0
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > fileLimit) throw Error("移动端单个导出文件不能超过 128 MiB")
      for (let offset = 0; offset < value.length;) {
        if (filled === blockSize) {
          yield { bytes: buffer, final: false }
          filled = 0
        }
        const amount = Math.min(blockSize - filled, value.length - offset)
        buffer.set(value.subarray(offset, offset + amount), filled)
        offset += amount
        filled += amount
      }
    }
    if (!filled) throw Error("导出文件为空，请重试")
    yield { bytes: buffer.subarray(0, filled), final: true }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function encode(bytes: Uint8Array) {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary)
}

function transferId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("")
}

async function nativeExport(source: Response | Blob, name: string, mimeType: string, check: () => void): Promise<SaveStatus> {
  let id = ""
  let index = 0
  try {
    for await (const { bytes, final } of blocks(source)) {
      check()
      if (!final && !id) id = transferId()
      const part = { name, mimeType, base64: encode(bytes) }
      const result = await ledgerPlugin.saveFile(id ? { ...part, id, index, final } : part)
      const status = result?.status
      if (final && (status === "saved" || status === "shared" || status === "cancelled")) return status
      if (final || status !== "pending") throw Error("未收到系统保存回执，请检查目标位置后重试")
      index++
    }
    throw Error("未能读取导出文件")
  } catch (error) {
    if (id) {
      try {
        await ledgerPlugin.saveFile({ name, mimeType, id, index, final: false, base64: "", abort: true })
      } catch { /* 清理失败仍应显示导出时的原始错误 */ }
    }
    if (error && typeof error === "object" && "code" in error &&
      (error.code === "UNIMPLEMENTED" || error.code === "UNAVAILABLE")) {
      throw Error("此版本无法打开系统保存，请升级应用或通过浏览器导出")
    }
    throw error
  }
}

export async function saveDownload(response: Response, name: string, verify: () => void) {
  const mimeType = name.endsWith(".json") ? "application/json" : "text/csv"
  const received = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase()
  if (response.status !== 200 || (mobile && received !== mimeType)) {
    await response.body?.cancel()
    throw Error("导出文件不完整或格式异常，请重试")
  }
  return saveExport(response, name, mimeType, verify)
}

// 浏览器只知道下载请求已发起，不能推断文件已保存。
export async function saveExport(source: Response | Blob, name: string, mimeType: string, verify?: () => void) {
  if (mobile) {
    const version = sessionVersion()
    return nativeExport(source, name, mimeType, verify ?? (() => assertSession(version)))
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL("body" in source ? await source.blob() : source)
  link.download = name
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
}
