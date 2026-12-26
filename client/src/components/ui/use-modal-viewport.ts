import { useEffect, useRef, useState } from "react"
import { Capacitor } from "@capacitor/core"

export function isIOSRuntime(): boolean {
  if (Capacitor.getPlatform?.() === "ios") return true
  if (typeof window === "undefined") return false
  const mygoPlatform = (window as { mygo?: { platform?: string } }).mygo?.platform
  if (mygoPlatform === "ios") return true
  return window.location?.protocol === "mygo:" && /iPhone|iPad|iPod/i.test(navigator.userAgent)
}

export function useIsMobile() {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)")
    const onChange = () => setMobile(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])
  return mobile
}

// WKWebView 的 scrollIntoView 还会平移窗口。只在输入框被标题或底栏挡住时滚动正文。
function revealInput(body: HTMLDivElement) {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !body.contains(active)) return
  if (!active.matches("input, textarea") && !active.isContentEditable) return
  const visible = body.getBoundingClientRect()
  const field = active.getBoundingClientRect()
  const padding = Math.min(12, Math.max(0, (visible.height - field.height) / 2))
  if (field.bottom + padding > visible.bottom) body.scrollTop += field.bottom + padding - visible.bottom
  else if (field.top - padding < visible.top) body.scrollTop += field.top - padding - visible.top
}

export function useModalViewport(isMobile: boolean, open: boolean, iosFooter: boolean, iosSafeArea: boolean) {
  const contentRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollTimer = useRef<number | undefined>(undefined)
  const [visualViewport, setVisualViewport] = useState<{ height: number; keyboardInset: number; coverBackdrop: boolean } | null>(null)

  useEffect(() => {
    if (!isMobile || !open || typeof window === "undefined") {
      setVisualViewport(null)
      return
    }

    const viewport = window.visualViewport
    const openedHeight = window.innerHeight
    let frame = 0
    const update = () => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const height = viewport?.height || window.innerHeight
        // iOS 原生窗口聚焦时已自动平移。再扣 offsetTop 会把固定底栏推回键盘下方。
        const offsetTop = iosFooter ? 0 : viewport?.offsetTop || 0
        const keyboardInset = Math.max(0, window.innerHeight - height - offsetTop)
        // WKWebView 也可能同步缩小窗口或平移背景，键盘此时没有额外的 bottom 偏移。
        const coverBackdrop = iosFooter && iosSafeArea && (keyboardInset > 0 || height < openedHeight || !!viewport?.offsetTop)
        setVisualViewport((previous) => (
          previous?.height === height && previous.keyboardInset === keyboardInset && previous.coverBackdrop === coverBackdrop
            ? previous
            : { height, keyboardInset, coverBackdrop }
        ))

        if (scrollTimer.current) window.clearTimeout(scrollTimer.current)
        // iOS 窗口与可见视口同步缩小时 inset 为零，仍需等系统平移结束后复查。
        if (!iosFooter && !keyboardInset) return
        const active = document.activeElement
        if (!(active instanceof HTMLElement) || !contentRef.current?.contains(active)) return
        scrollTimer.current = window.setTimeout(() => {
          if (document.activeElement !== active) return
          if (iosFooter) {
            if (bodyRef.current) revealInput(bodyRef.current)
          } else {
            active.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "auto" })
          }
        }, 80)
      })
    }

    update()
    viewport?.addEventListener("resize", update)
    viewport?.addEventListener("scroll", update)
    window.addEventListener("resize", update)
    if (iosFooter) document.addEventListener("focusin", update)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      if (scrollTimer.current) window.clearTimeout(scrollTimer.current)
      viewport?.removeEventListener("resize", update)
      viewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
      if (iosFooter) document.removeEventListener("focusin", update)
    }
  }, [isMobile, open, iosFooter, iosSafeArea])

  // 校验消息出现也会压缩正文，此时键盘和窗口都可能没有变化。
  const observeBody = iosFooter && open && !!visualViewport
  useEffect(() => {
    const body = bodyRef.current
    if (!observeBody || !body || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => revealInput(body))
    observer.observe(body)
    return () => observer.disconnect()
  }, [observeBody])

  return { contentRef, bodyRef, visualViewport }
}
