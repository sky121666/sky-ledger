import { useSearchParams } from "react-router-dom"
import { PageTopBar } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import { RulesPage } from "@/features/rules"
import { CatalogIconManager } from "./CatalogIconManager"

const tabs = {
  categories: "分类",
  tags: "标签",
  rules: "自动归类规则",
} as const

type WorkbenchTab = keyof typeof tabs

function readTab(raw: string | null): WorkbenchTab {
  if (raw === "tags" || raw === "rules") return raw
  return "categories"
}

export function CatalogWorkbench() {
  const [params, setParams] = useSearchParams()
  const active = readTab(params.get("tab"))

  function switchTab(next: WorkbenchTab) {
    const updated = new URLSearchParams(params)
    if (next === "categories") updated.delete("tab")
    else updated.set("tab", next)
    setParams(updated, { replace: true })
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <PageTopBar title="分类与归类">
        <SegmentedControl
          value={active}
          items={tabs}
          onChange={switchTab}
          className="flex-nowrap whitespace-nowrap [&>button]:max-sm:px-2.5 [&>button]:max-sm:text-[12.5px]"
        />
      </PageTopBar>
      {active === "rules" ? (
        <RulesPage embedded />
      ) : (
        <CatalogIconManager mode={active} />
      )}
    </div>
  )
}
