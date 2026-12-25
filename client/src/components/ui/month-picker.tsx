import { useState } from "react"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { cn, formatMonthHeading, monthISO } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { Button } from "./button"

export function MonthPicker({
  value,
  onChange,
  variant = "button",
  className,
}: {
  value: string
  onChange: (ym: string) => void
  variant?: "button" | "heading"
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const safe = /^\d{4}-\d{2}$/.test(value) ? value : monthISO()
  const [year, setYear] = useState(() => Number(safe.slice(0, 4)))
  const activeMonth = safe
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(Number(safe.slice(0, 4)))
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        {variant === "heading" ? (
          <button type="button" className={cn(
            "-ml-2 inline-flex h-10 cursor-pointer items-center gap-1 rounded-[var(--radius-slot)] px-2 transition-colors hover:bg-[var(--slot)]/75 active:bg-[var(--slot)]",
            className,
          )}>
            <h1 className="m-0 text-[20px] max-md:text-[19px] font-bold tracking-[-0.025em] tabular-nums">{formatMonthHeading(safe)}</h1>
            <ChevronDown size={16} strokeWidth={1.75} className="text-[var(--muted)]" />
          </button>
        ) : (
          <button
            type="button"
            className={cn(
              "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--radius-slot)] bg-[var(--slot)] px-3 text-[13.5px] font-medium tabular-nums text-[var(--ink)] max-md:h-10 transition-[background-color,color,scale] duration-150 ease-[var(--ease-out-strong)] hover:bg-[var(--slot-hover)] motion-safe:active:scale-[0.98]",
              className,
            )}
          >
            <span>{safe.replace("-", " / ")}</span>
            <ChevronDown size={14} className="text-[var(--muted)]" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[248px] p-3" align={variant === "heading" ? "start" : "end"}>
        <div className="mb-2.5 flex items-center justify-between">
          <Button variant="icon" size="icon-sm" aria-label="上一年" onClick={() => setYear((y) => y - 1)}>
            <ChevronLeft size={15} />
          </Button>
          <span className="text-[14px] font-semibold tabular-nums">{year} 年</span>
          <Button variant="icon" size="icon-sm" aria-label="下一年" onClick={() => setYear((y) => y + 1)}>
            <ChevronRight size={15} />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {Array.from({ length: 12 }, (_, i) => {
            const ym = `${year}-${String(i + 1).padStart(2, "0")}`
            const selected = ym === activeMonth
            return (
              <button
                type="button"
                key={ym}
                onClick={() => {
                  onChange(ym)
                  setOpen(false)
                }}
                className={cn(
                  "h-9 cursor-pointer rounded-xl text-[13px] font-medium tabular-nums motion-safe:active:scale-[0.95] transition-[background-color,color,scale] duration-150",
                  selected
                    ? "bg-[var(--accent)] text-[var(--on)]"
                    : "text-[var(--ink)] hover:bg-[var(--slot)]",
                )}
              >
                {i + 1} 月
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
