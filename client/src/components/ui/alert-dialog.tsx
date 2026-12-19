import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react"
import * as AlertPrimitive from "@radix-ui/react-alert-dialog"
import { Button } from "./button"

export interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

const ConfirmContext = createContext<(opts: ConfirmOptions) => Promise<boolean>>(async () => false)

export function useConfirm() {
  return useContext(ConfirmContext)
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback((options: ConfirmOptions) => {
    setOpts(options)
    setOpen(true)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  const finish = (result: boolean) => {
    const fn = resolver.current
    resolver.current = null
    setOpen(false)
    fn?.(result)
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertPrimitive.Root open={open} onOpenChange={(open) => !open && finish(false)}>
        <AlertPrimitive.Portal>
          <AlertPrimitive.Overlay className="sky-fade-anim fixed inset-0 z-[70] bg-black/30 backdrop-blur-[4px]" />
          <AlertPrimitive.Content data-slot="dialog-content" className="sky-dialog-anim fixed top-1/2 left-1/2 z-[80] w-[min(92vw,380px)] -translate-x-1/2 -translate-y-1/2 rounded-[24px] border border-[var(--edge)] bg-[var(--card)] p-6 shadow-[var(--shadow-pop)] outline-none">
            <AlertPrimitive.Title className="m-0 text-[16px] font-semibold text-[var(--ink)]">
              {opts?.title}
            </AlertPrimitive.Title>
            {opts?.description && (
              <AlertPrimitive.Description className="mt-2 text-[13.5px] leading-relaxed text-[var(--muted)]">
                {opts.description}
              </AlertPrimitive.Description>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <AlertPrimitive.Cancel asChild>
                <Button variant="soft" onClick={() => finish(false)}>
                  {opts?.cancelLabel || "取消"}
                </Button>
              </AlertPrimitive.Cancel>
              <AlertPrimitive.Action asChild>
                <Button
                  variant={opts?.destructive ? "danger" : "primary"}
                  onClick={() => finish(true)}
                >
                  {opts?.confirmLabel || "确认"}
                </Button>
              </AlertPrimitive.Action>
            </div>
          </AlertPrimitive.Content>
        </AlertPrimitive.Portal>
      </AlertPrimitive.Root>
    </ConfirmContext.Provider>
  )
}
