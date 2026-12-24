import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { BookOpen, Check, ChevronDown, Settings } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tip } from "@/components/ui"
import { kinds, listBooks, roles, switchBook } from "@/features/books"
import { currentBook, isBookMember, isPrimaryBook, type Book } from "@/platform/bookSession"
import { cn } from "@/lib/utils"

export function BookSwitcher({ collapsed = false, rail = false }: { collapsed?: boolean; rail?: boolean }) {
  const current = currentBook()
  const member = isBookMember()
  const name = isPrimaryBook() ? "主账本" : current.name
  const role = current.role === "owner" ? "" : roles[current.role]
  const mounted = useRef(false)
  const [books, setBooks] = useState<Book[]>([])
  const [busy, setBusy] = useState<"loading" | "switching">()
  const [error, setError] = useState("")
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function run(book?: Book) {
    if (busy || member) return
    setError("")
    setBusy(book ? "switching" : "loading")
    try {
      if (book) await switchBook(book.id, () => mounted.current)
      else {
        setBooks([])
        const result = await listBooks()
        if (mounted.current) setBooks(result.items)
      }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "账本操作失败，请重试")
    } finally {
      if (mounted.current) setBusy(undefined)
    }
  }

  const style = cn(
    "inline-flex h-9 min-w-0 items-center justify-center gap-1 rounded-[var(--radius-chip)] px-2 text-xs text-[var(--ink-secondary)]",
    rail ? "border border-[var(--edge)] bg-[var(--card)] text-[13px] font-medium hover:border-[var(--edge-strong)]" : "bg-transparent hover:bg-[var(--slot)]",
    collapsed ? "mx-auto w-9" : rail ? "w-full justify-start gap-2 px-3" : "max-w-40 max-lg:max-w-28 max-sm:max-w-[32vw]",
  )
  const content = <>
    <BookOpen size={15} className="shrink-0" />
    {!collapsed && <span className="truncate">{name}</span>}
    {!collapsed && role && <span className="shrink-0 text-[var(--muted)]">{role}</span>}
    {!collapsed && !member && <ChevronDown size={12} className="ml-auto shrink-0" />}
  </>
  if (member) {
    const info = <span className={style} title={name}>{content}</span>
    return collapsed ? <Tip label={`${name} · ${role}`} side="right">{info}</Tip> : info
  }
  const trigger = <DropdownMenuTrigger aria-label={`切换账本，当前${name}`} className={cn(style, "cursor-pointer max-md:h-10 transition-[background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.98]")}>
    {content}
  </DropdownMenuTrigger>
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => { if (open) void run() }}>
      {collapsed ? <Tip label={name} side="right">{trigger}</Tip> : trigger}
      <DropdownMenuContent align="start" side={collapsed ? "right" : "bottom"}
        className="w-60">
        {busy && <div role="status" className="p-2 text-xs">{busy === "loading" ? "正在读取账本…" : "正在切换账本…"}</div>}
        {error && <div role="alert" className="p-2 text-xs text-[var(--danger)]">{error}</div>}
        {books.map((book) => (
          <DropdownMenuItem key={book.id} disabled={!!busy || book.id === current.id}
            onSelect={(event) => { event.preventDefault(); void run(book) }}>
            <span className="truncate">{book.name}</span>
            <span className="ml-auto shrink-0 text-xs text-[var(--muted)]">{kinds[book.kind]}</span>
            {book.id === current.id && <Check size={14} />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem asChild disabled={busy === "switching"}>
          <Link to="/tools/books"><Settings size={15} />管理账本</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
