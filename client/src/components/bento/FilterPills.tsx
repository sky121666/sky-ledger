import { useState, type ReactNode } from "react"
import { ChevronDown, Search, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input, Popover, PopoverContent, PopoverTrigger } from "@/components/ui"

export function SearchPillInput({
  value,
  onChange,
  placeholder = "搜索",
  className,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn("relative flex min-w-[160px] flex-1 items-center", className)}>
      <Search size={14} className="pointer-events-none absolute left-3 text-[var(--muted)]" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 rounded-full pr-8 pl-8 text-[13.5px] max-md:h-10"
      />
      {value && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => onChange("")}
          className="absolute right-2 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--slot-hover)] hover:text-[var(--ink)]"
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}

export function FilterChip({
  label,
  active,
  onClear,
  children,
}: {
  label: string
  active?: boolean
  onClear?: () => void
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors max-md:h-10",
            active
              ? "border-transparent bg-[var(--accent-soft)] text-[var(--accent-ink)]"
              : "border-[var(--edge)] bg-[var(--slot)] text-[var(--ink-secondary)] hover:bg-[var(--slot-hover)] hover:text-[var(--ink)]",
          )}
        >
          <span>{label}</span>
          {active && onClear ? (
            <span
              role="button"
              tabIndex={0}
              aria-label={`清除${label}`}
              onClick={(e) => {
                e.stopPropagation()
                onClear()
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation()
                  onClear()
                }
              }}
              className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/10"
            >
              <X size={11} />
            </span>
          ) : (
            <ChevronDown size={13} className="opacity-65" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-3" align="start">
        {typeof children === "function" ? children(close) : children}
      </PopoverContent>
    </Popover>
  )
}
