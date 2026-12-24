import { useState } from "react"
import { DayPicker } from "react-day-picker"
import { format, parseISO, isValid } from "date-fns"
import { zhCN } from "date-fns/locale"
import { Calendar } from "lucide-react"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { Button } from "./button"

function parseDate(v?: string) {
  if (!v) return undefined
  const d = parseISO(v)
  return isValid(d) ? d : undefined
}

export function DatePicker({
  value,
  onChange,
  placeholder = "选择日期",
  allowClear = false,
  className,
  ariaLabel,
}: {
  value: string
  onChange: (iso: string) => void
  placeholder?: string
  allowClear?: boolean
  className?: string
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const selected = parseDate(value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            "inline-flex h-10 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-3 text-[13.5px] font-medium tabular-nums text-[var(--ink)] transition-colors outline-none hover:border-[var(--edge-strong)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] max-md:h-11",
            !value && "text-[var(--muted)]",
            className,
          )}
        >
          <span className="truncate">{value || placeholder}</span>
          <Calendar size={15} className="shrink-0 text-[var(--muted)]" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3" align="start">
        <DayPicker
          mode="single"
          locale={zhCN}
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => {
            if (d) {
              onChange(format(d, "yyyy-MM-dd"))
              setOpen(false)
            }
          }}
          classNames={{
            root: "text-[13px] text-[var(--ink)] select-none",
            months: "flex flex-col gap-2",
            month: "space-y-2",
            month_caption: "flex h-8 items-center justify-center relative font-semibold",
            nav: "flex items-center justify-between absolute inset-x-0 top-0 h-8 pointer-events-none",
            button_previous: "pointer-events-auto inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--slot)] text-[var(--muted)]",
            button_next: "pointer-events-auto inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[var(--slot)] text-[var(--muted)]",
            month_grid: "border-collapse",
            weekdays: "flex",
            weekday: "w-9 text-center text-[11.5px] font-medium text-[var(--muted)] pb-1",
            week: "flex mt-0.5",
            day: "w-9 h-9 p-0 text-center",
            day_button: "inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[13px] tabular-nums motion-safe:active:scale-[0.95] transition-[background-color,color,scale] duration-150 hover:bg-[var(--slot)]",
            selected: "[&>button]:bg-[var(--accent)] [&>button]:text-[var(--on)] [&>button]:font-semibold [&>button]:hover:bg-[var(--accent)]",
            today: "[&>button]:ring-1 [&>button]:ring-[var(--accent)]/40",
            outside: "opacity-35",
          }}
        />
        {allowClear && value && (
          <div className="mt-2 flex justify-end border-t border-[var(--edge)] pt-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onChange("")
                setOpen(false)
              }}
            >
              清空
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
