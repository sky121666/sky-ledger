import { useQuery } from "@tanstack/react-query"
import { resetSessionDisplay } from "./sessionDisplay"
import { client } from "@/core"
import { api, getActiveSyncUser, server, syncWidgetBundle } from "@/platform/bridge"
import { assertSession, currentBook, isBookMember, sessionVersion, stageBook, validBook, type Book } from "@/platform/bookSession"
import { checkQueue } from "@/platform/ledgerGuard"
import { clearSyncMemory, withLedgerReplacement } from "@/platform/syncQueue"
import { hasBookDraft } from "./api"

export type Catalog = { items: Book[]; current_id: string }

export async function listBooks(): Promise<Catalog> {
  const result = await api("books") as Catalog
  if (!Array.isArray(result?.items) || !result.items.every(validBook) || currentBook().id !== result.current_id ||
    !result.items.some(b => b.id === result.current_id) || result.items.some(b => (b.role === "owner") === isBookMember())) {
    throw Error("账本身份不匹配，请重新登录")
  }
  return result
}

export function useCatalog() {
  return useQuery({
    queryKey: ["books", currentBook().id], queryFn: listBooks, networkMode: "always",
    staleTime: 0, gcTime: 0, refetchOnWindowFocus: true,
  })
}

export async function switchBook(id: string, mounted: () => boolean) {
  const version = sessionVersion()
  const user = getActiveSyncUser()
  function check() {
    assertSession(version)
    if (!mounted() || !user || user !== getActiveSyncUser() || isBookMember()) throw Error("登录身份已更改，请刷新")
    if (hasBookDraft() || document.querySelector('[data-slot="dialog-content"]')) {
      throw Error("请先完成或关闭正在编辑的草稿和邀请，再切换账本")
    }
  }
  check()
  await checkQueue(server(), user)
  const next = (await listBooks()).items.find(b => b.id === id)
  if (!next || next.id === currentBook().id) throw Error("请选择其他可用账本")
  await withLedgerReplacement(async () => {
    await checkQueue(server(), user)
    check()
    await stageBook(next, user, check)
    resetSessionDisplay()
    clearSyncMemory()
    client.clear()
    await syncWidgetBundle(null)
    location.reload()
  })
}
