import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Capacitor } from "@capacitor/core"
import * as Dialog from "@radix-ui/react-dialog"
import { Drawer } from "vaul"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "./button"

function useIsMobile() {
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

export function ResponsiveModal({
  open = true,
  title,
  onClose,
  children,
  footer,
  className,
  iosSafeArea = false,
}: {
  open?: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
  iosSafeArea?: boolean
}) {
  const isMobile = useIsMobile()
  const iosFooter = isMobile && !!footer && Capacitor.getPlatform?.() === "ios"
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
            active.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" })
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

  if (isMobile) {
    const protectTop = iosFooter && iosSafeArea
    // 输入法切换时顶部 inset 可能暂为零。加上标题上方的抓手和内边距，标题仍在状态栏下方。
    const safeTop = protectTop ? "max(32px, env(safe-area-inset-top, 0px))" : "env(safe-area-inset-top, 0px)"
    const drawerStyle: CSSProperties | undefined = visualViewport
      ? {
          maxHeight: iosFooter && (protectTop || visualViewport.keyboardInset)
            ? `min(92dvh, calc(${visualViewport.height}px - ${safeTop}))`
            : `min(92dvh, ${visualViewport.height}px)`,
          bottom: visualViewport.keyboardInset ? `${visualViewport.keyboardInset}px` : undefined,
        }
      : undefined
    return (
      // 只由可见视口管理高度和底边，避免 Vaul 在收起键盘后留下固定高度。
      <Drawer.Root open={open} repositionInputs={false} onOpenChange={(next) => !next && onClose()}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-40 bg-black/36"
            style={visualViewport?.coverBackdrop ? { backgroundColor: "color-mix(in srgb, var(--bg), black 36%)" } : undefined} />
          <Drawer.Content
            ref={contentRef}
            data-slot="dialog-content"
            aria-describedby={undefined}
            tabIndex={-1}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              contentRef.current?.focus({ preventScroll: true })
            }}
            style={drawerStyle}
            className={cn(
              "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] w-full flex-col rounded-t-[26px] border-t border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-pop)] outline-none",
              !footer && "pb-[calc(18px+env(safe-area-inset-bottom))]",
            )}
          >
            <div className="mx-auto mt-2.5 mb-1 h-1.5 w-10 rounded-full bg-[var(--edge-strong)]" />
            <div className="flex items-center justify-between px-5 py-2.5">
              <Drawer.Title className="m-0 text-[15.5px] font-semibold text-[var(--ink)]">{title}</Drawer.Title>
              <Button variant="icon" size="icon-sm" aria-label="关闭" onClick={onClose}>
                <X size={16} />
              </Button>
            </div>
            <div ref={bodyRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1", footer ? "pb-3" : "pb-2")}>{children}</div>
            {footer && (
              <div className="shrink-0 border-t border-[var(--edge)]/70 bg-[var(--card)] px-5 pt-2.5 pb-[calc(12px+env(safe-area-inset-bottom))]">
                {footer}
              </div>
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    )
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-40 bg-black/36" />
        <Dialog.Content
          data-slot="dialog-content"
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
          }}
          className={cn(
            "sky-dialog-anim fixed top-1/2 left-1/2 z-50 max-h-[88dvh] w-[min(94vw,496px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-6 shadow-[var(--shadow-pop)] outline-none",
            className,
          )}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="m-0 text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="icon" size="icon-sm" aria-label="关闭">
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>
          {children}
          {footer && <div className="mt-4">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
