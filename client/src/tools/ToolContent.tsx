import { Quick } from "@/features/ledger"
import type { ToolEntry } from "./catalog"
import type { ToolModule } from "./modules"
import { ToolSlotView } from "./ToolSlotView"

export { PlanNotice, EmbeddedPlanPanel } from "./ToolSlotView"

export function ToolContent({ entry, slot }: { entry: ToolEntry; slot?: keyof ToolModule }) {
  return <ToolSlotView entry={entry} slot={slot} repaymentEditor={Quick} />
}
