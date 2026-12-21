import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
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

export function ResponsiveModal({
  open = true,
  title,
  onClose,
  children,
  footer,
  className,
}: {
  open?: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const isMobile = useIsMobile()
  const contentRef = useRef<HTMLDivElement>(null)
  const scrollTimer = useRef<number | undefined>(undefined)
  const [visualViewport, setVisualViewport] = useState<{ height: number; keyboardInset: number } | null>(null)

  useEffect(() => {
    if (!isMobile || !open || typeof window === "undefined") {
      setVisualViewport(null)
      return
    }

    const viewport = window.visualViewport
    let frame = 0
    const update = () => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        const height = viewport?.height || window.innerHeight
        const offsetTop = viewport?.offsetTop || 0
        const keyboardInset = Math.max(0, window.innerHeight - height - offsetTop)
        setVisualViewport((previous) => (
          previous?.height === height && previous.keyboardInset === keyboardInset
            ? previous
            : { height, keyboardInset }
        ))

        if (keyboardInset > 0) {
          const active = document.activeElement
          if (active instanceof HTMLElement && contentRef.current?.contains(active)) {
            if (scrollTimer.current) window.clearTimeout(scrollTimer.current)
            scrollTimer.current = window.setTimeout(() => {
              active.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" })
            }, 80)
          }
        }
      })
    }

    update()
    viewport?.addEventListener("resize", update)
    viewport?.addEventListener("scroll", update)
    window.addEventListener("resize", update)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      if (scrollTimer.current) window.clearTimeout(scrollTimer.current)
      viewport?.removeEventListener("resize", update)
      viewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [isMobile, open])

  if (isMobile) {
    const drawerStyle: CSSProperties | undefined = visualViewport
      ? {
          maxHeight: `min(92dvh, ${visualViewport.height}px)`,
          bottom: visualViewport.keyboardInset ? `${visualViewport.keyboardInset}px` : undefined,
        }
      : undefined
    return (
      <Drawer.Root open={open} onOpenChange={(next) => !next && onClose()}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-40 bg-black/36" />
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
            <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1", footer ? "pb-3" : "pb-2")}>{children}</div>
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
