import { useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from "react"
import { ConfirmProvider, TipProvider } from "@/components/ui"
import { client } from "@/core"
import { resetSessionDisplay } from "@/features/books"
import { currentBook } from "@/platform/bookSession"
import { setActiveSyncUser } from "@/platform/bridge"
import { clearSyncMemory } from "@/platform/syncQueue"
import type { AuthStatus } from "@/types/api"
import { AppToaster } from "./AppToaster"

function identity(status?: AuthStatus) {
  if (!status?.authenticated || !status.user) return ""
  const book = status.book ?? currentBook()
  return [book.id, book.role, status.user.id].join(":")
}

function watchIdentity(change: () => void) {
  return client.getQueryCache().subscribe(event => {
    if (event.type === "updated" && event.query.queryKey[0] === "status") change()
  })
}

function liveIdentity() {
  const state = client.getQueryState<AuthStatus>(["status"])
  return state?.status === "pending" ? undefined : identity(state?.data)
}

export function SessionBoundary({ status, children }: { status?: AuthStatus; children: ReactNode }) {
  const key = useMemo(() => identity(status), [status])
  // 查询订阅按批次通知。身份已切换而父页面尚未更新时，旧页面不能再发起请求。
  const live = useSyncExternalStore(watchIdentity, liveIdentity)
  useLayoutEffect(() => {
    let previous = key
    // 在状态写入时清理旧消息。等到卸载时才清理，会误删随后发出的断网或过期说明。
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.query.queryKey[0] !== "status") return
      if (event.action.type !== "success" && event.action.type !== "error") return
      const next = event.query.state.data as AuthStatus | undefined
      const current = identity(next)
      const changed = previous && previous !== current
      previous = current
      if (!changed) return
      resetSessionDisplay()
      client.removeQueries({ predicate: q => q.queryKey[0] !== "status" })
      setActiveSyncUser(next?.user?.id ?? 0)
      clearSyncMemory()
    })
  }, [key])

  // 每个身份使用独立的提示容器和确认框，避免淡出动画或未确认的旧操作跨会话。
  return (
    <ConfirmProvider key={live ?? key}>
      <TipProvider>{live === undefined || live === key ? children : null}</TipProvider>
      <AppToaster />
    </ConfirmProvider>
  )
}
