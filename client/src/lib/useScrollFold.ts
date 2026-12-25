import { useEffect, useState } from "react"

function match(query: string) {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(query).matches
    : false
}

export function useIsMobile() {
  const [mobile, setMobile] = useState(() => match("(max-width: 767px)"))
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(max-width: 767px)")
    const onChange = (e: MediaQueryListEvent) => setMobile(e.matches)
    setMobile(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return mobile
}

export function useIsRailViewport() {
  const [wide, setWide] = useState(() => match("(min-width: 960px)"))
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(min-width: 960px)")
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches)
    setWide(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return wide
}

export function useScrollDirectionFold(enabled: boolean, resetKey?: string) {
  const [folded, setFolded] = useState(false)
  useEffect(() => {
    setFolded(false)
  }, [enabled, resetKey])
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return
    let lastY = window.scrollY
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        const y = Math.max(0, window.scrollY)
        const delta = y - lastY
        if (y < 32) {
          setFolded(false)
          lastY = y
        } else if (delta > 12 && y > 68) {
          setFolded(true)
          lastY = y
        } else if (delta < -8) {
          setFolded(false)
          lastY = y
        }
        ticking = false
      })
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [enabled, resetKey])
  return enabled && folded
}
