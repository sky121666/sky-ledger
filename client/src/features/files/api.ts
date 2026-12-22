import { useQuery } from "@tanstack/react-query"
import { getActiveSyncUser, request } from "@/platform/bridge"
import { currentBook, sessionVersion } from "@/platform/bookSession"
import type { Transaction } from "@/types/api"

const extensions = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }
type Media = keyof typeof extensions
export const accepted = Object.keys(extensions).join(",")

export interface FileInfo {
  id: number
  mime_type: Media
  size_bytes: number
  created_at: string
}

export interface FileList {
  transaction: Transaction
  items: FileInfo[]
  used_bytes: number
  used_count: number
  max_total_bytes: number
  max_total_count: number
  max_file_bytes: number
  max_per_transaction: number
}

export function formatSize(size: number) {
  if (size < 1024) return size + " B"
  return size < 1024 ** 2 ? Number((size / 1024).toFixed(1)) + " KiB" : Number((size / 1024 ** 2).toFixed(2)) + " MiB"
}

export function fileLabel(item: FileInfo) {
  return `receipt-${item.id}.${extensions[item.mime_type]}`
}

// Some native pickers omit MIME for a document. The server verifies the
// actual bytes independently and never receives the local filename.
function uploadType(file: File) {
  if (file.type === "image/jpg" || file.type === "image/pjpeg") return "image/jpeg"
  if (file.type && file.type !== "application/octet-stream") return file.type
  const suffix = file.name.split(".").at(-1)?.toLowerCase()
  if (suffix === "jpeg") return "image/jpeg"
  return Object.entries(extensions).find(([, ext]) => ext === suffix)?.[0] ?? ""
}

export function invalidFile(data: FileList, file?: File) {
  if (data.items.length >= data.max_per_transaction) return "这笔交易已达到附件上限，请先删除不需要的附件"
  if (data.used_count >= data.max_total_count || data.used_bytes >= data.max_total_bytes) return "账本附件已满，请先清理附件"
  if (!file) return ""
  if (!file.size) return "文件为空，请重新选择"
  if (file.size > data.max_file_bytes) return `文件过大，单件上限 ${formatSize(data.max_file_bytes)}`
  if (file.size + data.used_bytes > data.max_total_bytes) return "账本剩余容量不足，请先清理附件"
  if (!Object.hasOwn(extensions, uploadType(file))) return "仅支持 JPG、PNG、WebP 图片或 PDF 发票"
  return ""
}

export const filePath = (tx: number) => `transactions/${tx}/files`

// Online-only. Do not copy originals, filenames or metadata into snapshots or the outbox.
export function useFileQuery<T>(path: string) {
  const key = [path, "files", currentBook().id, getActiveSyncUser(), sessionVersion()]
  const query = useQuery<T>({
    queryKey: key,
    queryFn: async () => (await request(path)).json(),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    networkMode: "always",
  })
  return { ...query, key }
}

export async function changeFile(data: FileList, target: File | FileInfo): Promise<FileList> {
  const path = filePath(data.transaction.id)
  const headers = { "If-Unmodified-Since": data.transaction.updated_at }
  if ("id" in target) return (await request(path + "/" + target.id, "DELETE", undefined, undefined, headers)).json()
  const message = invalidFile(data, target)
  if (message) throw Error(message)
  return (await request(path, "POST", target, undefined, { ...headers, "Content-Type": uploadType(target) })).json()
}

export async function readFile(tx: number, item: FileInfo) {
  const response = await request(filePath(tx) + "/" + item.id)
  if (response.headers.get("Content-Type") !== "application/octet-stream") throw Error("附件格式异常，请刷新后再试")
  const body = await response.blob()
  if (body.size !== item.size_bytes || !Object.hasOwn(extensions, item.mime_type)) throw Error("附件已变化，请刷新后再试")
  return body
}

export function saveFile(body: Blob, item: FileInfo) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(body)
  link.download = fileLabel(item)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

export function fileError(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "网络不可用，请联网刷新后再试"
}
