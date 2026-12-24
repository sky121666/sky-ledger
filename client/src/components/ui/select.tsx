import * as SelectPrimitive from "@radix-ui/react-select"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

export interface SelectOption {
  value: string
  label: string
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder = "请选择",
  ariaLabel,
  className,
  disabled,
}: {
  value: string
  onValueChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  ariaLabel?: string
  className?: string
  disabled?: boolean
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          "inline-flex h-10 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)] px-3 text-[14px] text-[var(--ink)] transition-[color,background-color,border-color,scale] duration-150 motion-safe:active:scale-[0.99] outline-none hover:border-[var(--edge-strong)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] disabled:opacity-50 max-md:h-11",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon asChild>
          <ChevronDown size={15} className="shrink-0 text-[var(--muted)]" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={6}
          collisionPadding={16}
          className="sky-popover-anim origin-[var(--radix-select-content-transform-origin)] z-[60] max-h-[min(16rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(90vw,32rem)] overflow-y-auto rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-1.5 shadow-[var(--shadow-pop)]"
        >
          <SelectPrimitive.Viewport>
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                title={opt.label}
                className="relative flex min-h-[36px] min-w-0 cursor-pointer items-center justify-between rounded-[var(--radius-slot)] transition-colors duration-100 px-3 pr-8 text-[13.5px] font-medium text-[var(--ink)] outline-none select-none data-[highlighted]:bg-[var(--slot)]"
              >
                <SelectPrimitive.ItemText className="min-w-0 truncate">{opt.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2.5 text-[var(--accent)]">
                  <Check size={14} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
