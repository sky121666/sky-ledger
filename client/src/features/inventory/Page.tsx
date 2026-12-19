import { useState } from "react"
import { BentoCard, BentoGrid, PageTopBar, ScrollFadeRow, SearchPillInput } from "@/components/bento"
import { Button, EmptyState, SegmentedControl, Skeleton, useDelayedFlag } from "@/components/ui"
import { cn } from "@/core"
import { tabs, useInventory, type EditorState } from "./api"
import { InventoryItemCard } from "./InventoryItemCard"
import { InventoryModals } from "./InventoryModals"

export function Inventory() {
  const [tab, setTab] = useState<keyof typeof tabs>("all")
  const [q, search] = useState("")
  const [editor, open] = useState<EditorState>()
  const { data, isLoading, isFetching } = useInventory(tab, q)
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimGrid = useDelayedFlag(isFetching && !!data, 240, 300)
  const counts = data?.counts
  const query = q.trim()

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
        <SearchPillInput placeholder="搜索名称或条码" value={q} onChange={search} />
        <Button variant="primary" onClick={() => open({ mode: "新增物品" })}>
          新增物品
        </Button>
      </PageTopBar>
      <ScrollFadeRow>
        <SegmentedControl
          items={tabs}
          value={tab}
          onChange={setTab}
          counts={counts && { ...counts, expiring: counts.expiring + counts.expired }}
        />
      </ScrollFadeRow>
      <BentoGrid className={cn("transition-opacity duration-150", dimGrid && "opacity-70")}>
        {showSkeleton ? (
          <>
            <Skeleton className="col-span-6 h-[188px] rounded-[22px] max-md:col-span-12" />
            <Skeleton className="col-span-6 h-[188px] rounded-[22px] max-md:col-span-12" />
          </>
        ) : !data ? (
          isLoading ? <div className="col-span-12 h-[188px]" aria-hidden /> : null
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
