import { toast } from "sonner"
import type { SaveStatus } from "@/platform/ledgerNative"

export function notifyExport(status: SaveStatus | undefined, label: string) {
  if (status === "cancelled") toast.message("已取消导出")
  else if (status === "saved") toast.success(label + "已保存")
  else if (status === "shared") toast.success(label + "已分享")
  else toast.success("已开始下载" + label)
}

export function exportError(error: unknown) {
  if (error instanceof TypeError) return "请检查网络连接后重试"
  return error instanceof Error ? error.message : "请稍后重试"
}
