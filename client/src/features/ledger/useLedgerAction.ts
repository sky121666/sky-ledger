import { useEffect, useRef } from "react"
import type { SetURLSearchParams } from "react-router-dom"

export function useLedgerAction(
  params: URLSearchParams, setParams: SetURLSearchParams, quick: () => void, openImport: () => void,
) {
  const consumed = useRef<URLSearchParams | null>(null)
  useEffect(() => {
    const action = params.get("action")
    if (consumed.current === params || (action !== "quick" && action !== "import")) return
    consumed.current = params
    const next = new URLSearchParams(params)
    next.delete("action")
    setParams(next, { replace: true })
    if (action === "quick") quick()
    else openImport()
  }, [params, setParams, quick, openImport])
}
