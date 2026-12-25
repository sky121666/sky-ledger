import type { ReactNode } from "react"
import { CircleHelp } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { cn } from "@/lib/utils"

export function HelpTip({
  label,
  children,
  align = "start",
  sideOffset = 6,
  className,
}: {
  label: string
  children: ReactNode
  align?: "start" | "center" | "end"
  sideOffset?: number
  className?: string
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "-m-1.5 inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full p-1.5 text-[var(--muted)] transition-colors outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
            className,
          )}
        >
          <span className="inline-flex size-[18px] items-center justify-center rounded-full bg-[var(--slot)]">
            <CircleHelp aria-hidden size={13.5} strokeWidth={1.75} />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={sideOffset}
        onClick={(e) => e.stopPropagation()}
        className="w-[min(276px,calc(100vw-28px))] px-3 py-2.5 text-[12.5px] leading-relaxed font-normal text-[var(--ink-secondary)]"
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
