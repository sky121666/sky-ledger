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
        collisionPadding={16}
        align={align}
        className={cn(
          "sky-popover-anim origin-[var(--radix-dropdown-menu-content-transform-origin)] z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto grid min-w-[164px] gap-0.5 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-1.5 shadow-[var(--shadow-pop)] outline-none",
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
        "flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[var(--radius-slot)] transition-colors duration-100 px-3 text-[13.5px] font-medium text-[var(--ink)] outline-none select-none data-[highlighted]:bg-[var(--slot)]",
        className,
      )}
      {...props}
    />
  )
}
