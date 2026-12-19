import { useState } from "react"
import { BentoGrid, PageTopBar, SearchPillInput } from "@/components/bento"
import { Button, SegmentedControl, Skeleton } from "@/components/ui"
import { tabs, useInventory, type EditorState } from "./api"
import { InventoryItemCard } from "./InventoryItemCard"
import { InventoryModals } from "./InventoryModals"

export function Inventory() {
  const [tab, setTab] = useState<keyof typeof tabs>("all")
  const [q, search] = useState("")
  const [editor, open] = useState<EditorState>()
  const data = useInventory(tab, q)
  const counts = data?.counts
  return (
    <>
      <PageTopBar title="物品">
        <SearchPillInput placeholder="搜索名称或条码" value={q} onChange={search} />
        <Button variant="primary" onClick={() => open({ mode: "新增物品" })}>
          新增物品
        </Button>
      </PageTopBar>
      <div className="overflow-x-auto">
        <SegmentedControl
          items={tabs}
          value={tab}
          onChange={setTab}
          counts={counts && { ...counts, expiring: counts.expiring + counts.expired }}
        />
      </div>
      <BentoGrid>
        {!data ? (
          <Skeleton className="col-span-12 h-40" />
        ) : data.items.length ? (
          data.items.map((item) => <InventoryItemCard key={item.id} item={item} open={open} />)
        ) : (
          <p className="col-span-12 py-10 text-center text-[var(--muted)]">暂无物品</p>
        )}
      </BentoGrid>
      {editor && <InventoryModals editor={editor} close={() => open(undefined)} />}
    </>
  )
}
