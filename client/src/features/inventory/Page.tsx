import { useEffect, useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { Plus, ScanLine } from "lucide-react"
import { BentoCard, BentoGrid, PageTopBar, SearchPillInput, StatTile } from "@/components/bento"
import { Button, EmptyState, Skeleton, buttonVariants, useDebouncedValue, useDelayedFlag } from "@/components/ui"
import { cn, useApp } from "@/core"
import { useIsMobile } from "@/lib/useScrollFold"
import { toolOrigin } from "@/tools/context"
import { tabs, useInventory, type EditorState } from "./api"
import { InventoryEmptyState } from "./InventoryEmptyState"
import { InventoryItemCard } from "./InventoryItemCard"
import { InventoryModals } from "./InventoryModals"
import { parseInventoryCreateIntent } from "./inventoryIntent"

export function Inventory() {
  const isMobile = useIsMobile()
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const origin = toolOrigin(useLocation())
  const [tab, setTab] = useState<keyof typeof tabs>("all")
  const [q, search] = useState("")
  const debouncedQ = useDebouncedValue(q, 200)
  const [editor, open] = useState<EditorState>()
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const parsed = parseInventoryCreateIntent(params)
    if (!parsed) return
    setTab(parsed.tab)
    open(parsed.editor)
    setParams(parsed.cleaned, { replace: true })
  }, [params, setParams])
  const { data, error, isLoading, isError, isFetching, refetch } = useInventory(tab, debouncedQ)
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimGrid = useDelayedFlag(isFetching && !!data, 240, 300)
  const counts = data?.counts
  const query = q.trim()

  const tileClass = (key: keyof typeof tabs) => cn(
    "border bg-[var(--card)] shadow-[var(--shadow-card)]",
    "motion-safe:active:scale-[0.98] transition-[border-color,background-color,scale] duration-150",
    tab === key ? "border-[var(--accent)]/55 bg-[var(--accent-soft)]/35 ring-1 ring-[var(--accent)]/25" : "border-[var(--edge)]",
  )

  return (
    <>
      <PageTopBar title="物品">
        {!isMobile && <SearchPillInput placeholder="搜索名称或条码" value={q} onChange={search} />}
        {aiEnabled && (
          <Link to="/tools/shopping" state={origin} className={buttonVariants({ variant: "soft", className: "no-underline" })}>
            <ScanLine size={15} aria-hidden />
            小票识别
          </Link>
        )}
        <Button variant="primary" onClick={() => open({ mode: "新增物品" })}>
          <Plus size={15} />
          新增物品
        </Button>
      </PageTopBar>
      {isMobile && (
        <div className="mb-3">
          <SearchPillInput placeholder="搜索名称或条码" value={q} onChange={search} className="max-w-none" />
        </div>
      )}
      <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        <StatTile label="全部物品" value={counts?.all ?? "—"} dotColor="var(--ink)" active={tab === "all"} onClick={() => setTab("all")} className={tileClass("all")} />
        <StatTile label="家庭药箱" value={counts?.medicine ?? "—"} dotColor="var(--tone-rose)" active={tab === "medicine"} onClick={() => setTab("medicine")} className={tileClass("medicine")} />
        <StatTile label="临期与过期" value={counts ? counts.expiring + counts.expired : "—"} dotColor="var(--warn)" active={tab === "expiring"} onClick={() => setTab("expiring")} className={tileClass("expiring")} />
        <StatTile label="待买清单" value={counts?.restock ?? "—"} dotColor="var(--accent)" active={tab === "restock"} onClick={() => setTab("restock")} className={tileClass("restock")} />
      </div>
      <BentoGrid className={cn("transition-opacity duration-150", dimGrid && "opacity-70")}>
        {showSkeleton ? (
          <>
            <Skeleton className="col-span-12 h-[188px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
            <Skeleton className="col-span-12 h-[188px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
            <Skeleton className="col-span-12 h-[188px] rounded-[var(--radius-card)] lg:col-span-6 xl:col-span-4" />
          </>
        ) : !data ? (
          isLoading ? <div className="col-span-12 h-[188px]" aria-hidden /> : isError ? (
            <BentoCard span={12}>
              <EmptyState
                kind="failed"
                title="物品数据暂不可用"
                description={error instanceof Error ? error.message : "请联网后重试"}
                action={<Button onClick={() => void refetch()}>重试</Button>}
              />
            </BentoCard>
          ) : null
        ) : data.items.length ? (
          data.items.map((item) => <InventoryItemCard key={item.id} item={item} open={open} />)
        ) : (
          <BentoCard span={12}>
            <InventoryEmptyState query={query} tab={tab} onClearSearch={() => search("")} onAdd={() => open({ mode: "新增物品" })} />
          </BentoCard>
        )}
      </BentoGrid>
      {editor && <InventoryModals editor={editor} close={() => open(undefined)} />}
    </>
  )
}
