import { useEffect, useState, type ReactNode } from "react"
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
  className,
}: {
  open?: boolean
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
}) {
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <Drawer.Root open={open} onOpenChange={(next) => !next && onClose()}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-40 bg-black/32 backdrop-blur-[4px]" />
          <Drawer.Content
            data-slot="dialog-content"
            aria-describedby={undefined}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] w-full flex-col rounded-t-[26px] border-t border-[var(--edge)] bg-[var(--card)] pb-[calc(18px+env(safe-area-inset-bottom))] shadow-[var(--shadow-pop)] outline-none"
          >
            <div className="mx-auto mt-2.5 mb-1 h-1.5 w-10 rounded-full bg-[var(--edge-strong)]" />
            <div className="flex items-center justify-between px-5 py-2.5">
              <Drawer.Title className="m-0 text-[15.5px] font-semibold text-[var(--ink)]">{title}</Drawer.Title>
              <Button variant="icon" size="icon-sm" aria-label="关闭" onClick={onClose}>
                <X size={16} />
              </Button>
            </div>
            <div className="overflow-y-auto px-5 pt-1 pb-2">{children}</div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    )
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-40 bg-black/28 backdrop-blur-[6px]" />
        <Dialog.Content
          data-slot="dialog-content"
          aria-describedby={undefined}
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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
