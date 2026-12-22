import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"
import { ArrowLeftRight, BookOpen } from "lucide-react"
import { useApp } from "@/core"
import { bookScope, currentBook, isBookMember, isPrimaryBook, principalId, server, sessionCurrent } from "@/platform/bookSession"
import { otherQueuedBooks } from "@/platform/offlineStore"
import { kinds, useBookDraft } from "./api"

export function useOtherQueuedBooks() {
  const { user } = useApp()
  const enabled = !!user && user === principalId() && !isBookMember() && sessionCurrent()
  const { data } = useQuery({
    queryKey: ["other-queued-books", bookScope(server(), "auth")],
    queryFn: otherQueuedBooks,
    enabled, gcTime: 0, staleTime: 0, networkMode: "always",
    refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 30_000,
  })
  return enabled && data ? data : []
}

export function BookNotice({ quickOpen }: { quickOpen: boolean }) {
  useBookDraft(quickOpen)
  const others = useOtherQueuedBooks()
  if (isBookMember() || (isPrimaryBook() && !others.length)) return null
  const book = currentBook()
  return (
    <Link to="/tools/books" className="mb-3 flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-[13px] text-[var(--accent-ink)]">
      <BookOpen size={16} aria-hidden />
      <div className="min-w-0 flex-1">
        <strong className="block truncate">{book.name}</strong>
        {!!others.length && <span>另有 {others.length} 本账本待同步，联网后请切换处理</span>}
      </div>
      <span className="shrink-0">{kinds[book.kind]}账本 · 管理</span>
      <ArrowLeftRight size={15} aria-hidden />
    </Link>
  )
}
