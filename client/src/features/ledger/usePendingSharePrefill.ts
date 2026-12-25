import { useEffect, useRef, type Dispatch, type SetStateAction } from "react"
import { consumePendingShare } from "@/platform/ledgerNative"

// Prefill pending iOS share text only when AI quick-entry opens without user input.
export function usePendingSharePrefill(
  open: boolean,
  initialText: string,
  text: string,
  setText: Dispatch<SetStateAction<string>>,
) {
  const editedRef = useRef(false)
  const textRef = useRef(text)
  textRef.current = text

  useEffect(() => {
    if (!open) {
      editedRef.current = false
      return
    }
    if (initialText || editedRef.current || textRef.current.trim()) return
    let active = true
    void consumePendingShare().then((payload) => {
      if (!active || !payload?.text) return
      setText((prev) => (prev.trim() || editedRef.current ? prev : payload.text))
    })
    return () => { active = false }
  }, [open, initialText, setText])

  return () => { editedRef.current = true }
}
