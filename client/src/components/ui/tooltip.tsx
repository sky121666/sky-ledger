import type { ReactElement, ReactNode } from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

export function TipProvider({ children }: { children: ReactNode }) {
  return <TooltipPrimitive.Provider delayDuration={500} skipDelayDuration={400}>{children}</TooltipPrimitive.Provider>
}

interface TipProps {
  label: ReactNode
  shortcut?: string
  side?: "top" | "bottom" | "left" | "right"
  sideOffset?: number
  children: ReactElement
}

export function Tip({ label, shortcut, side = "top", sideOffset = 6, children }: TipProps) {
  return (
    <TooltipPrimitive.Root disableHoverableContent>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          data-slot="tooltip-content"
          side={side}
          sideOffset={sideOffset}
          collisionPadding={8}
          className="sky-tooltip-anim pointer-events-none z-[90] flex items-center gap-2 rounded-full bg-[var(--ink)] px-3 py-1.5 text-xs font-medium text-[var(--card)] shadow-[var(--shadow-pop)]"
        >
          {label}
          {shortcut && <kbd className="rounded-md border border-current/25 px-1 text-[11px] opacity-80">{shortcut}</kbd>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}
