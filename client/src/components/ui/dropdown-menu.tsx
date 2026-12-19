import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu"
import { cn } from "@/lib/utils"

export const DropdownMenu = DropdownPrimitive.Root
export const DropdownMenuTrigger = DropdownPrimitive.Trigger

export function DropdownMenuContent({
  className,
  sideOffset = 8,
  align = "end",
  ...props
}: DropdownPrimitive.DropdownMenuContentProps) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        align={align}
        className={cn(
          "sky-popover-anim z-50 grid min-w-[164px] gap-0.5 rounded-2xl border border-[var(--edge)] bg-[var(--card)]/92 p-1.5 shadow-[var(--shadow-pop)] backdrop-blur-2xl outline-none",
          className,
        )}
        {...props}
      />
    </DropdownPrimitive.Portal>
  )
}

export function DropdownMenuItem({ className, ...props }: DropdownPrimitive.DropdownMenuItemProps) {
  return (
    <DropdownPrimitive.Item
      className={cn(
        "flex min-h-[38px] cursor-pointer items-center gap-2 rounded-xl px-3 text-[13.5px] font-medium text-[var(--ink)] outline-none select-none data-[highlighted]:bg-[var(--slot)]",
        className,
      )}
      {...props}
    />
  )
}
