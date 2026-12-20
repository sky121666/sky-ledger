import { useEffect, useState } from "react"
import type { CsvImportResult } from "@/types/api"
import type { CsvCategorySuggestion } from "@/types/csv"
import { classifyCsvCategories } from "./api"

export function useCsvAiCategoryAssist(preview: CsvImportResult | null) {
  const [suggestions, setSuggestions] = useState<CsvCategorySuggestion[]>([])
  const [overrides, setOverrides] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState("")

  useEffect(() => {
    setSuggestions([])
    setOverrides({})
    setMessage("")
  }, [preview])

  const run = async () => {
    const rows = (preview?.preview_rows ?? []).filter((row) => !row.category_id).slice(0, 50)
    if (rows.length === 0) return
    setLoading(true)
    setMessage("")
    try {
      const groups = new Map<"expense" | "income", Array<{ row_key: string; type: "expense" | "income"; text: string }>>()
      rows.forEach((row) => {
        const type = row.type === "income" ? "income" : "expense"
        const group = groups.get(type) ?? []
        group.push({ row_key: row.row_key, type, text: [row.remark, row.pay_method].filter(Boolean).join(" · ") })
        groups.set(type, group)
      })
      const results = await Promise.all([...groups].map(([type, items]) => classifyCsvCategories(type, items)))
      const labels = new Map(rows.map((row) => [row.row_key, row.remark || row.pay_method || row.row_key]))
      const next = results.flatMap((result) => result.suggestions ?? []).map((item) => ({ ...item, text: labels.get(item.row_key) }))
      setSuggestions(next)
      const available = results.some((result) => result.available)
      const info = results.map((result) => result.message).find(Boolean)
      setMessage(available ? `AI 返回 ${next.length} 条建议，请确认后应用。` : info || "尚未配置 AI 服务")
    } catch (err) {
      setSuggestions([])
      setMessage(err instanceof Error ? err.message : "AI 分类建议失败")
    } finally {
      setLoading(false)
    }
  }

  const apply = () => {
    const next: Record<string, number> = {}
    suggestions.forEach((item) => {
      if (item.category_id > 0) next[item.row_key] = item.category_id
    })
    setOverrides(next)
    setMessage(`已应用 ${Object.keys(next).length} 条分类建议，重复判断仍使用本地规则。`)
  }

  return {
    suggestions,
    overrides,
    loading,
    message,
    unknownCount: (preview?.preview_rows ?? []).filter((row) => !row.category_id).length,
    run,
    apply,
  }
}
