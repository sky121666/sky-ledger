import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { useConfirm } from "@/components/ui"
import { client, useApp } from "@/core"
import { api, getActiveSyncUser, server, setActiveSyncUser } from "@/platform/bridge"
import { assertSession, currentBook, sessionVersion } from "@/platform/bookSession"
import { checkQueue, checkSync } from "@/platform/ledgerGuard"
import { buildScope, clearScopeSnapshots } from "@/platform/offlineStore"
import { clearLedgerSnapshots, withLedgerReplacement } from "@/platform/syncQueue"
import type { AuthStatus } from "@/types/api"

type Replacement = { action: "restore"; file: File } | { action: "clear" }
  | { action: "remote"; name: string; restore: () => Promise<unknown> }
const otherDevices = "请先同步其他设备，并暂停其他页面上的记账。本次只能检查本机队列。"

function currentUser(setup: boolean) {
  const active = getActiveSyncUser()
  if (active || !setup) return active
  // The setup wizard can precede Shell and its sync loop after a refresh.
  const auth = client.getQueryData<AuthStatus>(["status"])
  return auth?.authenticated ? auth.user?.id : undefined
}

async function clearPreviousViews(scope: string, setup: boolean) {
  if (!setup) setActiveSyncUser(0)
  toast.dismiss()
  const business = { predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== "status" }
  await client.cancelQueries(business)
  client.removeQueries(business)
  clearLedgerSnapshots()
  try {
    await clearScopeSnapshots(scope)
  } catch {
    return "服务器上的账本已更新，但本机旧快照清理失败。请保持联网并刷新核对，勿重复提交。"
  }
}

export function useLedgerReplacement(setup = false) {
  const ask = useConfirm()
  const { user: appUser } = useApp()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  return async (op: Replacement) => {
    const origin = server()
    const version = sessionVersion()
    const user = currentUser(setup)
    if (!user || (appUser && user !== appUser)) throw Error("无法确认当前账本，请刷新后重试。")
    const checkSession = () => {
      assertSession(version)
      if (!mounted.current || server() !== origin || currentUser(setup) !== user) throw Error("账本已切换，请重新确认。")
    }
    const restore = op.action !== "clear"
    let needsAccount = false
    if (op.action === "restore") {
      if (op.file.size > 128 * 1024 * 1024) throw Error("备份文件超过 128 MiB，无法恢复。")
      const data = JSON.parse(await op.file.text())
      if (data?.format !== "sky-ledger-v2" || data.schema_version !== 1) throw Error("无效的备份格式或版本")
      const accounts = data.data?.accounts
      needsAccount = Array.isArray(accounts) && !accounts.some((a) => a && !a.is_archived)
    }
    await checkQueue(origin, user)
    checkSession()
    const description = restore
      ? "将替换全部账务、导入批次与物品图片，旧备份中缺少的批次也会被清除。"
      : "将清空账务与导入批次，保留账号、偏好、AI 服务商与分类。"
    const ok = await ask({
      title: restore ? "恢复备份？" : "清空账务数据？",
      description: `当前账本「${currentBook().name}」。` + (op.action === "remote" ? `远端备份「${op.name}」。` : "") +
        description + "此操作不可撤销。" + otherDevices,
      confirmLabel: restore ? "替换并恢复" : "确认清空",
      destructive: true,
    })
    if (!ok) return null
    checkSync()
    return withLedgerReplacement(async () => {
      // The confirmation may have been open while another tab queued a write.
      await checkQueue(origin, user)
      checkSession()
      if (op.action === "remote") await op.restore()
      else if (op.action === "restore") await api("backup/restore", "POST", op.file)
      else await api("backup/clear-data", "POST", {})
      const warning = await clearPreviousViews(buildScope(origin, user), setup)
      return { warning, needsAccount }
    })
  }
}
