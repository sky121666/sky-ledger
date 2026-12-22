import { legacyPrefix } from "./bookSession"
import { buildScope, listOutbox } from "./offlineStore"
import { getSyncStatus } from "./syncQueue"

const blocked = "本机有待同步记录或冲突，请先在同步状态中处理，再继续。"

export function checkSync() {
  const state = getSyncStatus()
  if (state.syncing) throw Error("本机正在同步，请等待同步完成后重试。")
  if (state.pendingCount || state.conflictCount || state.items.length) throw Error(blocked)
}

export async function checkQueue(origin: string, user: number) {
  checkSync()
  let queued: boolean
  try {
    const legacy = Object.keys(localStorage).some((key) => key.startsWith(legacyPrefix(origin, user)))
    queued = legacy || (await listOutbox(buildScope(origin, user))).length > 0
  } catch {
    throw Error("无法核对本机待同步记录，请检查浏览器存储权限后重试。")
  }
  if (queued) throw Error(blocked)
  checkSync()
}
