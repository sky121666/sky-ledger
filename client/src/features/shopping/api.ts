import { api } from "@/platform/bridge"
import type { AIProvider } from "@/types/api"
import type { CompressedReceipt } from "@/lib/receiptImage"

interface Product {
  name: string
  quantity: number
  unit: string
  amount_cents: number
  category_id: number
  stock: boolean
  item_id: number
  expires_on: string
}

export interface Receipt {
  account_id: number
  merchant: string
  occurred_on: string
  amount_cents: number
  discount_cents: number
  image_sha256: string
  items: Product[]
}

export interface Scan extends Omit<Receipt, "account_id" | "items" | "amount_cents"> {
  amount_cents: number | null
  items: (Pick<Product, "name" | "quantity" | "unit"> & { amount_cents: number | null; category_name: string })[]
}

export interface History {
  page: number
  page_size: number
  total: number
  items: { id: number; transaction_id: number; active: boolean; created_at: string; receipt: Receipt }[]
}

export interface Purchase {
  transaction_id: number
  stock_count: number
  replayed: boolean
  allocations: { category_id: number; amount_cents: number }[]
}

export function scanReceipt(provider: AIProvider, file: CompressedReceipt): Promise<Scan> {
  return api("ai/shopping", "POST", {
    confirmed: true, provider_id: provider.id, base_url: provider.base_url, model: provider.model,
    mime_type: file.mime_type, image_base64: file.image_base64,
  })
}

export function saveReceipt(value: Receipt, key: string): Promise<Purchase> {
  return api("inventory/shopping", "POST", value, key)
}
