import type { EditorState, tabs } from "./api"

export function parseInventoryCreateIntent(params: URLSearchParams): {
  cleaned: URLSearchParams
  tab: keyof typeof tabs
  editor: EditorState
} | null {
  if (params.get("intent") !== "create") return null
  const cleaned = new URLSearchParams(params)
  cleaned.delete("intent")
  const take = (key: string) => {
    cleaned.delete(key)
    return params.get(key)?.trim() || undefined
  }
  const medicine = take("is_medicine") === "1"
  const quantity = Number(take("qty"))
  const raw = take("expense_cents") ?? ""
  const cents = Number(raw)
  const date = take("expires_on")
  const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date
  return {
    cleaned,
    tab: medicine ? "medicine" : "all",
    editor: {
      mode: "新增物品",
      seed: {
        name: take("name"),
        unit: take("unit"),
        category: take("category"),
        note: take("note"),
        is_medicine: medicine,
        expires_on: validDate ? date : undefined,
        quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : undefined,
        expense_cents: /^\d+$/.test(raw) && Number.isSafeInteger(cents) && cents > 0 ? cents : undefined,
      },
    },
  }
}
