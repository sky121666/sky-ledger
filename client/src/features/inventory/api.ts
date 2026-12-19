import { save, useApiData } from "@/core"
import type { InventoryBatch, InventoryItem, InventoryResponse } from "@/types/api"
export const tabs = { all: "全部", medicine: "药箱", expiring: "7天临期", restock: "待买清单" }
export type EditorState =
  | { mode: "新增物品" }
  | { mode: "编辑物品" | "补货"; item: InventoryItem }
  | { mode: "编辑批次"; batch: InventoryBatch }
export const items = "inventory/items"
export const batches = "inventory/batches"
export function useInventory(tab: keyof typeof tabs, q: string) {
  return useApiData<InventoryResponse>(`inventory?tab=${tab}&q=${encodeURIComponent(q)}`)
}
export function markRestock({ id, name, category, barcode, unit, is_medicine, note }: InventoryItem) {
  return save(items + "/" + id, { name, category, barcode, unit, is_medicine, note, needs_restock: true }, "PUT")
}
