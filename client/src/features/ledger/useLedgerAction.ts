import { useEffect, useRef } from "react"
import type { SetURLSearchParams } from "react-router-dom"
import { filtersFromParams } from "./api"

export function useLedgerAction(
  params: URLSearchParams, setParams: SetURLSearchParams, quick: () => void, openImport: () => void,
  onQuickDate?: (date: string) => void,
) {
  const consumed = useRef<URLSearchParams | null>(null)
  useEffect(() => {
    const action = params.get("action")
    if (consumed.current === params || (action !== "quick" && action !== "import")) return
    consumed.current = params
    const next = new URLSearchParams(params)
    next.delete("action")
    setParams(next, { replace: true })
    if (action === "import") return void openImport()
    const { start, end } = filtersFromParams(params, "")
    if (start && start === end && onQuickDate) onQuickDate(start)
    else quick()
  }, [params, setParams, quick, openImport, onQuickDate])
}
