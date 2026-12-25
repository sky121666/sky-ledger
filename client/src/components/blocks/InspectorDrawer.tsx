import type { CSSProperties, ReactNode } from "react"
import { Capacitor } from "@capacitor/core"
import * as Dialog from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { Drawer } from "vaul"
import { useIsMobile, useModalViewport } from "@/components/ui/use-modal-viewport"
import { cn } from "@/lib/utils"

export interface InspectorDrawerProps {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
  className?: string
}

export function InspectorDrawer({ open, title, subtitle, onClose, footer, children, className }: InspectorDrawerProps) {
  const isMobile = useIsMobile()
  const iosFooter = isMobile && footer != null && Capacitor.getPlatform?.() === "ios"
  const { contentRef, bodyRef, visualViewport } = useModalViewport(isMobile, open, iosFooter, false)
  const Title = isMobile ? Drawer.Title : Dialog.Title
  const onOpenChange = (next: boolean) => {
    if (!next) onClose()
  }
  const focusPanel = (e: Event) => {
    e.preventDefault()
    if (isMobile) contentRef.current?.focus({ preventScroll: true })
    else if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
  }
  const overlay = "sky-fade-anim fixed inset-0 z-40 bg-black/36"
  const panel = "fixed z-50 flex w-full flex-col border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-pop)] outline-none"
  const content = (
    <>
      <header className="sticky top-0 flex shrink-0 items-center gap-3 border-b border-[var(--edge)] px-5 py-4">
        <div className="min-w-0 flex-1 wrap-anywhere">
          <Title className="text-base font-semibold">{title}</Title>
          {subtitle && <p className="mt-1 text-sm text-[var(--ink-secondary)]">{subtitle}</p>}
        </div>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="grid size-9 max-md:size-10 cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.94] shrink-0 place-items-center rounded-[var(--radius-slot)] text-[var(--ink-secondary)] hover:bg-[var(--slot)]"
        >
          <X aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </header>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">{children}</div>
      {footer != null && <footer className="sticky bottom-0 shrink-0 border-t border-[var(--edge)] px-5 py-4">{footer}</footer>}
    </>
  )
  if (isMobile) {
    const drawerStyle: CSSProperties | undefined = visualViewport
      ? {
          maxHeight: `min(92dvh, ${visualViewport.height}px)`,
          bottom: visualViewport.keyboardInset ? `${visualViewport.keyboardInset}px` : undefined,
        }
      : undefined
    return (
      <Drawer.Root open={open} onOpenChange={onOpenChange} shouldScaleBackground={false} repositionInputs={false}>
        <Drawer.Portal>
          <Drawer.Overlay className={overlay} />
          <Drawer.Content
            ref={contentRef}
            data-slot="drawer-content"
            tabIndex={-1}
            onOpenAutoFocus={focusPanel}
            aria-describedby={undefined}
            style={drawerStyle}
            className={cn(panel, "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-[var(--radius-modal)] border-t pb-[var(--safe-bottom)]", className)}
          >
            <div aria-hidden className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-[var(--edge-strong)]" />
            {content}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    )
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content
          data-slot="drawer-content"
          tabIndex={-1}
          onOpenAutoFocus={focusPanel}
          aria-describedby={undefined}
          className={cn(panel, "sky-drawer-anim top-0 right-0 bottom-0 max-w-[440px] border-l", className)}
        >
          {content}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
