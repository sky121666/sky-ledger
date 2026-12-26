import { useEffect, useState } from "react"

const DESKTOP_QUERY = "(min-width: 1024px)"

function readDesktopMatch(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(DESKTOP_QUERY).matches
    : false
}

export function useDesktopWorkbench(): boolean {
  const [isDesktop, setIsDesktop] = useState(readDesktopMatch)
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia(DESKTOP_QUERY)
    const update = () => setIsDesktop(mq.matches)
    update()
    mq.addEventListener?.("change", update)
    return () => mq.removeEventListener?.("change", update)
  }, [])
  return isDesktop
}
