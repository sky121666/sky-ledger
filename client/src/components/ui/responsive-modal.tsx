import type { CSSProperties, ReactNode } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { Drawer } from "vaul"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "./button"
import { isIOSRuntime, useIsMobile, useModalViewport } from "./use-modal-viewport"

export { useIsMobile }

export function ResponsiveModal({
  open = true,
  title,
  onClose,
  children,
  footer,
  className,
  placement = "center",
  iosSafeArea = false,
}: {
  open?: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
  placement?: "center" | "drawer"
  iosSafeArea?: boolean
}) {
  const isMobile = useIsMobile()
  const iosFooter = isMobile && !!footer && isIOSRuntime()
  const { contentRef, bodyRef, visualViewport } = useModalViewport(isMobile, open, iosFooter, iosSafeArea)

  if (isMobile) {
    const protectTop = iosFooter && iosSafeArea
    // 输入法切换时顶部 inset 可能暂为零。加上标题上方的抓手和内边距，标题仍在状态栏下方。
    const inset = "var(--safe-top, env(safe-area-inset-top, 0px))"
    const safeTop = protectTop ? `max(32px, ${inset})` : inset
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
      <Drawer.Root shouldScaleBackground={false} open={open} repositionInputs={false} onOpenChange={(next) => !next && onClose()}>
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
              "fixed left-0 right-0 bottom-0 z-50 isolate flex max-h-[92dvh] w-full max-w-none flex-col overflow-x-clip rounded-t-[var(--radius-modal)] border-t border-[var(--edge)] bg-[var(--card)] shadow-[-1px_0_0_var(--card),1px_0_0_var(--card),var(--shadow-pop)] outline-none",
              "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-24! after:bg-[var(--card)]!",
              !footer && "pb-[calc(18px+var(--safe-bottom))]",
            )}
          >
            <div className="mx-auto mt-2.5 mb-1 h-1 w-9 shrink-0 rounded-full bg-[var(--edge-strong)]" />
            <div className="flex shrink-0 items-center justify-between bg-[var(--card)] px-5 py-2.5">
              <Drawer.Title className="m-0 text-[15.5px] font-semibold text-[var(--ink)]">{title}</Drawer.Title>
              <Button variant="icon" size="icon-sm" aria-label="关闭" onClick={onClose}>
                <X size={16} />
              </Button>
            </div>
            <div ref={bodyRef} className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--card)] px-5 pt-1", footer ? "pb-3" : "pb-2")}>{children}</div>
            {footer && (
              <div className="shrink-0 bg-[var(--card)] px-5 pt-2.5 pb-[calc(12px+var(--safe-bottom))]">
                {footer}
              </div>
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    )
  }

  const drawer = placement === "drawer"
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
            drawer
              ? "sky-drawer-anim fixed top-0 right-0 bottom-0 z-50 flex w-[min(94vw,460px)] flex-col overflow-hidden border-l border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-pop)] outline-none"
              : "sky-dialog-anim fixed top-1/2 left-1/2 z-50 flex max-h-[88dvh] w-[min(94vw,496px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius-modal)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-pop)] outline-none",
            className,
          )}
        >
          <div className={cn("shrink-0 flex items-center justify-between gap-2 px-6 pt-6 pb-4", drawer && "border-b border-[var(--edge)]")}>
            <Dialog.Title className="m-0 text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink)]">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="icon" size="icon-sm" aria-label="关闭">
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>
          <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-6", drawer && "pt-4", footer ? "pb-2" : "pb-6")}>
            {children}
          </div>
          {footer && <div className={cn("shrink-0 bg-[var(--card)] px-6 pt-3 pb-6", drawer && "border-t border-[var(--edge)]")}>{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
