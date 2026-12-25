import { useEffect, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { BentoCard, BentoGrid, PageTopBar, SearchPillInput, StatTile } from "@/components/bento"
import { Button, EmptyState, Skeleton, useDebouncedValue, useDelayedFlag } from "@/components/ui"
import { cn } from "@/core"
import { useIsMobile } from "@/lib/useScrollFold"
import { ToolOverflowMenu } from "@/tools/Shortcuts"
import { tabs, useInventory, type EditorState } from "./api"
import { InventoryItemCard } from "./InventoryItemCard"
import { InventoryModals } from "./InventoryModals"

export function Inventory() {
  const isMobile = useIsMobile()
  const [tab, setTab] = useState<keyof typeof tabs>("all")
  const [q, search] = useState("")
  const debouncedQ = useDebouncedValue(q, 200)
  const [editor, open] = useState<EditorState>()
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get("intent") !== "create") return
    const cleaned = new URLSearchParams(params)
    cleaned.delete("intent")
    const take = (key: string) => {
      cleaned.delete(key)
      return params.get(key)?.trim() || undefined
    }
    const medicine = take("is_medicine") === "1"
    const quantity = Number(take("qty"))
    const raw = take("expense_cents") ?? ""
    const cents = Number(raw)
    const date = take("expires_on")
    const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
      && new Date(date).toISOString().slice(0, 10) === date
    setTab(medicine ? "medicine" : "all")
    open({ mode: "新增物品", seed: {
      name: take("name"), unit: take("unit"), category: take("category"), note: take("note"),
      is_medicine: medicine, expires_on: validDate ? date : undefined,
      quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : undefined,
      expense_cents: /^\d+$/.test(raw) && Number.isSafeInteger(cents) && cents > 0 ? cents : undefined,
    } })
    setParams(cleaned, { replace: true })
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

  const renderEmpty = () => {
    if (query) {
      return (
        <EmptyState
          kind="no-results"
          title={`没有匹配「${query}」的物品`}
          action={
            <Button variant="secondary" size="sm" onClick={() => search("")}>
              清空搜索
            </Button>
          }
        />
      )
    }
    if (tab === "expiring") {
      return <EmptyState kind="all-done" title="目前没有临期或过期物品" />
    }
    if (tab === "restock") {
      return <EmptyState kind="all-done" title="待买清单已买齐" />
    }
    return (
      <EmptyState
        kind="first-use"
        title={tab === "medicine" ? "家庭药箱暂无药品" : "还没有录入物品"}
        action={
          <Button variant="primary" size="sm" onClick={() => open({ mode: "新增物品" })}>
            新增物品
          </Button>
        }
      />
    )
  }

  return (
    <>
      <PageTopBar title="物品">
        {!isMobile && <SearchPillInput placeholder="搜索名称或条码" value={q} onChange={search} />}
        <ToolOverflowMenu items={["shopping"]} />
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
        <StatTile
          label="全部物品"
          value={counts?.all ?? "—"}
          dotColor="var(--ink)"
          active={tab === "all"}
          onClick={() => setTab("all")}
          className={tileClass("all")}
        />
        <StatTile
          label="家庭药箱"
          value={counts?.medicine ?? "—"}
          active={tab === "medicine"}
          onClick={() => setTab("medicine")}
          className={tileClass("medicine")}
        />
        <StatTile
          label="临期与过期"
          value={counts ? counts.expiring + counts.expired : "—"}
          dotColor="var(--warn)"
          active={tab === "expiring"}
          onClick={() => setTab("expiring")}
          className={tileClass("expiring")}
        />
        <StatTile
          label="待买清单"
          value={counts?.restock ?? "—"}
          dotColor="var(--accent)"
          active={tab === "restock"}
          onClick={() => setTab("restock")}
          className={tileClass("restock")}
        />
      </div>
      <BentoGrid className={cn("transition-opacity duration-150", dimGrid && "opacity-70")}>
        {showSkeleton ? (
          <>
            <Skeleton className="col-span-6 h-[188px] rounded-[var(--radius-card)] max-md:col-span-12" />
            <Skeleton className="col-span-6 h-[188px] rounded-[var(--radius-card)] max-md:col-span-12" />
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
          <BentoCard span={12}>{renderEmpty()}</BentoCard>
        )}
      </BentoGrid>
      {editor && <InventoryModals editor={editor} close={() => open(undefined)} />}
    </>
  )
}
