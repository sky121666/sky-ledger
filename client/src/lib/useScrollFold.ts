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

function isRailScreen() {
  if (!match("(min-width: 960px)")) return false
  // 手机横屏宽度可能接近 960px，但高度通常不足 450px，避免手机端切出桌面侧栏。
  return !(typeof window !== "undefined" && window.innerHeight > 0 && window.innerHeight < 540)
}

export function useIsRailViewport() {
  const [wide, setWide] = useState(isRailScreen)
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mq = window.matchMedia("(min-width: 960px)")
    const sync = () => setWide(mq.matches && !(window.innerHeight > 0 && window.innerHeight < 540))
    sync()
    mq.addEventListener("change", sync)
    window.addEventListener("resize", sync, { passive: true })
    return () => {
      mq.removeEventListener("change", sync)
      window.removeEventListener("resize", sync)
    }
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
