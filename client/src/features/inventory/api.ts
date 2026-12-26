import { useQuery } from "@tanstack/react-query"
import { save } from "@/core"
import { api } from "@/platform/bridge"
import type { InventoryBatch, InventoryItem, InventoryResponse } from "@/types/api"
export const tabs = { all: "全部", medicine: "药箱", expiring: "7天临期", restock: "待买清单" }
export type EditorState =
  | { mode: "新增物品"; seed?: {
      name?: string
      unit?: string
      category?: string
      is_medicine?: boolean
      quantity?: number
      expires_on?: string
      expense_cents?: number
      note?: string
    } }
  | { mode: "编辑物品" | "补货"; item: InventoryItem }
  | { mode: "编辑批次"; batch: InventoryBatch }
export const items = "inventory/items"
export const batches = "inventory/batches"
export function useInventory(tab: keyof typeof tabs, q: string) {
  const path = `inventory?tab=${tab}&q=${encodeURIComponent(q)}`
  return useQuery<InventoryResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<InventoryResponse>,
    placeholderData: (prev) => prev,
  })
}
export function markRestock({ id, name, category, barcode, unit, is_medicine, note }: InventoryItem) {
  return save(items + "/" + id, { name, category, barcode, unit, is_medicine, note, needs_restock: true }, "PUT")
}
export function uploadItemImage(id: number, payload: { image_base64: string; mime_type: string }) {
  return api(`${items}/${id}/image`, "PUT", payload) as Promise<InventoryItem>
}
export function deleteItemImage(id: number) {
  return api(`${items}/${id}/image`, "DELETE") as Promise<InventoryItem>
}
export interface InventoryVisionDraft {
  name: string
  category: string
  unit: string
  quantity: number
  is_medicine: boolean
  expires_on: string
  note: string
}
export function recognizeInventoryPhoto(payload: { image_base64: string; mime_type: string }) {
  return api("ai/inventory-item", "POST", payload) as Promise<InventoryVisionDraft>
}
