import { useState } from "react"
import { Plus } from "lucide-react"
import { BentoCard, PageTopBar } from "@/components/bento"
import { Button } from "@/components/ui"
import { LibraryManager } from "./LibraryManager"

function LibraryView({ mode }: { mode: "templates" | "recurring" }) {
  const templates = mode === "templates"
  const [creating, setCreating] = useState(false)
  return <>
    <PageTopBar title={templates ? "记账模板" : "周期记账"}>
      <Button variant="primary" onClick={() => setCreating(true)}>
        <Plus size={16} />{templates ? "新建模板" : "新建周期"}
      </Button>
    </PageTopBar>
    <BentoCard>
      <LibraryManager mode={mode} creating={creating} setCreating={setCreating} />
    </BentoCard>
  </>
}

export function TemplatesTool() {
  return <LibraryView mode="templates" />
}

export function RecurringTool() {
  return <LibraryView mode="recurring" />
}
