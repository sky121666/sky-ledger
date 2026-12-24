import * as PopoverPrimitive from "@radix-ui/react-popover"
import { cn } from "@/lib/utils"
import { useIsMobile } from "./use-modal-viewport"

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger

export function PopoverContent({
  className,
  align = "start",
  sideOffset = 8,
  collisionPadding,
  onOpenAutoFocus,
  ...props
}: PopoverPrimitive.PopoverContentProps) {
  const mobile = useIsMobile()
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding ?? (mobile ? { top: 64, right: 12, bottom: 96, left: 12 } : 16)}
        onOpenAutoFocus={onOpenAutoFocus ?? (mobile ? (e) => e.preventDefault() : undefined)}
        className={cn(
          "sky-popover-anim origin-[var(--radix-popover-content-transform-origin)] z-50 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-2 shadow-[var(--shadow-pop)] outline-none",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}
