import { useEffect, useRef, useState } from "react"
import type { CsvCategorySuggestion, CsvImportResult, CsvPreviewRow } from "@/types/csv"
import { classifyCsvCategories } from "./api"

const batchSize = 50

function description(row: CsvPreviewRow) {
  let text = row.remark || ""
  for (const value of [row.row_key, row.pay_method, row.account_name]) {
    if (value) text = text.replaceAll(value, " ")
  }
  return text.normalize("NFKC")
    .replace(/(?:订单号?|交易单号|交易号|流水号|支付方式|收\/付款方式|尾号)\s*[:#]?\s*[^·,\s]*/g, " ")
    .replace(/[^·,\s]*(?:银行|储蓄卡|借记卡|信用卡|卡\(|花呗|零钱|余额|白条|微信支付|支付宝|银联|财付通)[^·,\s]*/g, " ")
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+|[a-z0-9_-]*\p{N}[a-z0-9_-]*/giu, " ")
    .replace(/^[\s·,]+|[\s·,]+$/g, "").slice(0, 512) || "无描述"
}

// The caller keys this component by file. Rechecking accounts, duplicates or categories
// keeps previous suggestions in memory, but only current ready rows can use them.
export function useCsvAiCategoryAssist(preview: CsvImportResult, applied: Record<string, number>, enabled: boolean) {
  const [results, setResults] = useState(new Map<string, CsvCategorySuggestion>())
  const [progress, setProgress] = useState("")
  const [message, setMessage] = useState("")
  const runId = useRef(0)
  const running = useRef(false)

  useEffect(() => {
    setProgress("")
    setMessage("")
    return () => {
      runId.current++
      running.current = false
    }
  }, [preview, enabled])

  const rows = (preview.preview_rows ?? []).filter((row) =>
    (preview.source === "wechat" || preview.source === "alipay") &&
    row.status === "ready" && (row.type === "income" || row.type === "expense") &&
    (!row.category_id || Object.hasOwn(applied, row.row_key)),
  )
  const suggestions = rows.flatMap((row) => {
    const item = results.get(row.row_key)
    return item ? [{ row, item, applied: applied[row.row_key] === item.category_id }] : []
  })
  const pending = rows.filter((row) => !row.category_id && !results.has(row.row_key) && !Object.hasOwn(applied, row.row_key))

  const run = async () => {
    if (!enabled || running.current || !pending.length) return
    const id = ++runId.current
    running.current = true
    let sent = 0
    setMessage("")
    try {
      for (const type of ["expense", "income"] as const) {
        const group = pending.filter((row) => row.type === type)
        for (let i = 0; i < group.length; i += batchSize) {
          const batch = group.slice(i, i + batchSize)
          const keys = new Map<string, string>()
          const items = batch.map((row, index) => {
            const row_key = `item-${sent + index + 1}`
            keys.set(row_key, row.row_key)
            return { row_key, text: description(row) }
          })
          setProgress(`正在分析，还剩 ${pending.length - sent} 笔`)
          const response = await classifyCsvCategories(type, items)
          if (id !== runId.current) return
          if (!response.available) {
            setMessage(response.message || "AI 分类暂不可用，请检查默认服务商和上传授权")
            return
          }
          sent += batch.length
          setResults((previous) => {
            const next = new Map(previous)
            for (const suggestion of response.suggestions ?? []) {
              const key = keys.get(suggestion.row_key)
              if (key && !next.has(key) && suggestion.category_id > 0) next.set(key, { ...suggestion, row_key: key })
            }
            return next
          })
        }
      }
      setMessage(`已分析 ${sent} 笔，未返回建议的项目可重试。`)
    } catch (error) {
      if (id === runId.current) setMessage(error instanceof Error ? error.message : "AI 分类失败")
    } finally {
      if (id === runId.current) {
        running.current = false
        setProgress("")
      }
    }
  }

  return { suggestions, remaining: pending.length, progress, message, run }
}
