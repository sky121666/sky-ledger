import { useCallback, useEffect, useRef, useState } from "react"

export function useIsMobile() {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const onChange = (e: MediaQueryListEvent) => setMobile(e.matches)
    setMobile(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return mobile
}

export function useIsRailViewport() {
  const [wide, setWide] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 960px)").matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 960px)")
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches)
    setWide(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return wide
}

export function useScrollFold(enabled: boolean) {
  const [folded, setFolded] = useState(false)
  const reset = useRef(() => {})
  const unfold = useCallback(() => reset.current(), [])

  useEffect(() => {
    setFolded(false)
    if (!enabled) return
    let last = Math.max(0, window.scrollY)
    let distance = 0
    let current = false
    let lockedUntil = 0
    let timer: number | undefined

    function change(next: boolean) {
      window.clearTimeout(timer)
      distance = 0
      current = next
      lockedUntil = performance.now() + 320
      setFolded(next)
    }

    function evaluate() {
      window.clearTimeout(timer)
      const next = last > 48 && (current ? distance > -10 : distance >= 12)
      if (next === current) return
      const wait = lockedUntil - performance.now()
      if (wait > 0) timer = window.setTimeout(evaluate, wait)
      else change(next)
    }

    function scroll() {
      const y = Math.max(0, window.scrollY)
      const delta = y - last
      last = y
      distance = distance * delta < 0 ? delta : distance + delta
      evaluate()
    }

    reset.current = () => change(false)
    window.addEventListener("scroll", scroll, { passive: true })
    return () => {
      reset.current = () => {}
      window.clearTimeout(timer)
      window.removeEventListener("scroll", scroll)
    }
  }, [enabled])

  return { folded: enabled && folded, unfold }
}
