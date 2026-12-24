import { Quick } from "@/features/ledger"
import type { ToolEntry } from "./catalog"
import type { ToolSlot } from "./modules"
import { ToolSlotView } from "./ToolSlotView"

export { PlanNotice } from "./ToolSlotView"

export function ToolContent({ entry, slot }: { entry: ToolEntry; slot?: ToolSlot }) {
  return <ToolSlotView entry={entry} slot={slot} repaymentEditor={Quick} />
}
