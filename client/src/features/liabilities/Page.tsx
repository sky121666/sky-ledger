import { useEffect, useState } from "react"
import { useInRouterContext, useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { BentoGrid, PageTopBar } from "@/components/bento"
import { Button, SegmentedControl } from "@/components/ui"
import { useIsMobile } from "@/lib/useScrollFold"
import { ToolOverflowMenu } from "@/tools/Shortcuts"
import { tabs, type Tab, type Entry } from "./api"
import { LiabilityHero } from "./LiabilityHero"
import { PlanGrid } from "./PlanGrid"
import { LendingGrid } from "./LendingGrid"
import { LiabilityModals, type LiabilitySeed } from "./LiabilityModals"

type Editor = { row?: Entry; pay: boolean; seed?: LiabilitySeed }

function LiabilityIntent({ setTab, setEditor }: { setTab: (tab: Tab) => void; setEditor: (editor: Editor) => void }) {
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const intent = params.get("intent")
    if (intent !== "lending" && intent !== "plan") return
    const cleaned = new URLSearchParams(params)
    const take = (key: string) => {
      cleaned.delete(key)
      return params.get(key)?.trim() || undefined
    }
    const positive = (key: string) => {
      const raw = take(key) ?? ""
      const n = Number(raw)
      return /^\d+$/.test(raw) && Number.isSafeInteger(n) && n > 0 ? n : undefined
    }
    cleaned.delete("intent")
    const note = take("note")
    const seed: LiabilitySeed = intent === "plan" ? {
      name: take("name"), total_cents: positive("total_cents"), total_periods: positive("periods"),
      installment_cents: positive("installment_cents"), note,
    } : {
      counterparty: take("counterparty"), direction: take("direction") === "borrowed" ? "borrowed" : "lent",
      principal_cents: positive("amount_cents"), note,
    }
    setTab(intent === "plan" ? "plans" : "lendings")
    setEditor({ pay: false, seed })
    setParams(cleaned, { replace: true })
  }, [params, setParams, setTab, setEditor])
  return null
}

export function Liabilities() {
  const isMobile = useIsMobile()
  const routed = useInRouterContext()
  const [tab, setTab] = useState<Tab>("plans")
  const [editor, setEditor] = useState<Editor>()
  const open = (row?: Entry, pay = false) => setEditor({ row, pay })
  return (
    <>
      {routed && <LiabilityIntent setTab={setTab} setEditor={setEditor} />}
      <PageTopBar title="负债与借贷">
        <ToolOverflowMenu items={["cards"]} />
        {!isMobile && <SegmentedControl value={tab} onChange={setTab} items={tabs} />}
        <Button variant="primary" onClick={() => open()}>
          <Plus size={15} />
          新增{tab === "plans" ? "分期" : "借贷"}
        </Button>
      </PageTopBar>
      {isMobile && (
        <div className="mb-3.5">
          <SegmentedControl value={tab} onChange={setTab} items={tabs} className="flex w-full [&>button]:flex-1" />
        </div>
      )}
      <BentoGrid>
        <LiabilityHero tab={tab} />
        {tab === "plans" ? <PlanGrid open={open} /> : <LendingGrid open={open} />}
      </BentoGrid>
      {editor && <LiabilityModals tab={tab} {...editor} close={() => setEditor(undefined)} />}
    </>
  )
}
