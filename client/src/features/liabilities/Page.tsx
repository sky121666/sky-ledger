import { useState } from "react"
import { Plus } from "lucide-react"
import { BentoGrid, PageTopBar } from "@/components/bento"
import { Button, SegmentedControl } from "@/components/ui"
import { ToolShortcuts } from "@/tools/Shortcuts"
import { tabs, type Tab, type Entry } from "./api"
import { LiabilityHero } from "./LiabilityHero"
import { PlanGrid } from "./PlanGrid"
import { LendingGrid } from "./LendingGrid"
import { LiabilityModals } from "./LiabilityModals"

export function Liabilities() {
  const [tab, setTab] = useState<Tab>("plans")
  const [editor, setEditor] = useState<{ row?: Entry; pay: boolean }>()
  const open = (row?: Entry, pay = false) => setEditor({ row, pay })
  return (
    <>
      <PageTopBar title="负债与借贷">
        <ToolShortcuts items={["cards"]} />
        <SegmentedControl value={tab} onChange={setTab} items={tabs} />
        <Button variant="primary" onClick={() => open()}>
          <Plus size={15} />
          新增{tab === "plans" ? "分期" : "借贷"}
        </Button>
      </PageTopBar>
      <BentoGrid>
        <LiabilityHero tab={tab} />
        {tab === "plans" ? <PlanGrid open={open} /> : <LendingGrid open={open} />}
      </BentoGrid>
      {editor && <LiabilityModals tab={tab} {...editor} close={() => setEditor(undefined)} />}
    </>
  )
}
