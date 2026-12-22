import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeftRight, BookOpen, Check, Plus, UsersRound } from "lucide-react"
import { BentoCard, BentoGrid, CleanRow, PageTopBar } from "@/components/bento"
import { Badge, Button, Field, Input, SegmentedControl } from "@/components/ui"
import { api } from "@/platform/bridge"
import { currentBook, isPrimaryBook, type Book } from "@/platform/bookSession"
import { FamilyCard } from "./FamilyCard"
import { kinds, switchBook, useAction, useBookDraft, useCatalog } from "./api"

export function BookNotice({ quickOpen }: { quickOpen: boolean }) {
  useBookDraft(quickOpen)
  if (isPrimaryBook()) return null
  const book = currentBook()
  return (
    <Link to="/tools/books" className="mb-3 flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 text-[13px] text-[var(--accent-ink)]">
      <BookOpen size={16} aria-hidden />
      <strong className="min-w-0 flex-1 truncate">{book.name}</strong>
      <span>{kinds[book.kind]}账本 · 管理</span>
      <ArrowLeftRight size={15} aria-hidden />
    </Link>
  )
}

export function Tool() {
  const catalog = useCatalog()
  const active = catalog.data?.items.find(b => b.id === catalog.data.current_id)
  const [kind, setKind] = useState<Book["kind"]>("family")
  const [name, setName] = useState("")
  const [created, setCreated] = useState("")
  const create = useAction()
  const change = useAction()
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useBookDraft(!!name.trim())

  async function addBook() {
    if (!name.trim()) throw Error("请填写账本名称")
    const book: Book = await api("books", "POST", { name: name.trim(), kind })
    setCreated(book.name)
    setName("")
    await catalog.refetch()
  }

  return (
    <>
      <PageTopBar title="账本与家庭">
        <Button size="sm" onClick={() => void catalog.refetch()} loading={catalog.isFetching}>刷新账本</Button>
      </PageTopBar>
      {catalog.isPending && <p role="status">正在加载账本…</p>}
      {catalog.error && <p role="alert" className="text-sm text-[var(--danger)]">{catalog.error.message}</p>}
      {active?.role === "owner" && (
        <BentoGrid>
          <BentoCard span={7} title="我的账本" action={<Badge>{catalog.data?.items.length} 本</Badge>}>
            {catalog.data?.items.map(book => (
              <CleanRow key={book.id} title={book.name} sub={kinds[book.kind] + "账本"}
                icon={book.kind === "family" ? <UsersRound size={18} /> : <BookOpen size={18} />}>
                {book.id === active.id ? <Badge tone="accent"><Check size={13} />当前</Badge> : (
                  <Button size="sm" aria-label={`切换到${book.name}`} disabled={change.busy || create.busy}
                    onClick={() => void change.run(() => switchBook(book.id, () => mounted.current))}>切换</Button>
                )}
              </CleanRow>
            ))}
            {change.error && <p role="alert" className="text-sm text-[var(--danger)]">{change.error}</p>}
            <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">切换仅影响此标签页。切换前，请先同步本机记录，处理冲突并完成草稿。</p>
          </BentoCard>
          <BentoCard span={5} title="创建账本">
            <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void create.run(addBook) }}>
              <Field label="账本名称">
                <Input required maxLength={40} placeholder="例如，家庭日常" value={name} disabled={create.busy || change.busy}
                  onChange={e => { setName(e.target.value); setCreated("") }} />
              </Field>
              <SegmentedControl items={kinds} value={kind} onChange={setKind} />
              <p className="text-xs leading-relaxed text-[var(--muted)]">每本独立管理账户、交易和预算。只有家庭账本可邀请成员。</p>
              <Button variant="primary" type="submit" disabled={!name.trim() || change.busy} loading={create.busy}>
                <Plus size={16} />创建账本
              </Button>
              {create.error && <p role="alert" className="text-sm text-[var(--danger)]">{create.error}</p>}
              {created && <p role="status" className="break-all text-sm text-[var(--accent-ink)]">「{created}」已创建。切换后请先添加账户。</p>}
            </form>
          </BentoCard>
          {!isPrimaryBook() && (
            <BentoCard title="当前账本">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="min-w-0 break-all">在「{active.name}」中添加账户，开始记账。</span>
                <Link to="/accounts" className="font-medium text-[var(--accent-ink)]">前往账户</Link>
              </div>
            </BentoCard>
          )}
          {active.kind === "family" && <FamilyCard />}
        </BentoGrid>
      )}
    </>
  )
}
