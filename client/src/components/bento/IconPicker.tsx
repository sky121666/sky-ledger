import { useState } from "react"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger, Input } from "@/components/ui"
import { ICON_CATALOG, resolveIcon } from "./EntityIcon"

export function IconPicker({
  value,
  onChange,
  compact = false,
  ariaLabel = "选择图标",
}: {
  value: string
  onChange: (name: string) => void
  compact?: boolean
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const ActiveIcon = resolveIcon(value)
  const activeMeta = ICON_CATALOG.find((i) => i.name === value)
  const items = q.trim()
    ? ICON_CATALOG.filter((i) => i.label.includes(q.trim()) || i.name.includes(q.trim().toLowerCase()))
    : ICON_CATALOG

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          title={compact ? activeMeta?.label || "选择图标" : undefined}
          className={cn(
            "inline-flex cursor-pointer items-center rounded-xl border border-[var(--edge)] bg-[var(--slot)] text-[13.5px] font-medium text-[var(--ink)] transition-colors outline-none hover:border-[var(--edge-strong)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)]",
            compact ? "h-10 w-10 shrink-0 justify-center max-md:h-11 max-md:w-11" : "h-10 w-full gap-2.5 px-3 max-md:h-11",
          )}
        >
          {compact ? <ActiveIcon size={17} /> : (
            <>
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--card)] shadow-[var(--shadow-key)]">
                <ActiveIcon size={14} />
              </span>
              <span className="truncate">{activeMeta?.label || value || "选择图标"}</span>
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[292px] p-3" align="start">
        <Input
          placeholder="搜索图标"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="mb-2.5 h-9 text-[13px]"
        />
        <div className="grid max-h-[212px] grid-cols-6 gap-1.5 overflow-y-auto pr-0.5">
          {items.map(({ name, label, Icon }) => {
            const active = value === name
            return (
              <button
                type="button"
                key={name}
                title={label}
                aria-label={label}
                onClick={() => {
                  onChange(name)
                  setOpen(false)
                }}
                className={cn(
                  "flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-all",
                  active
                    ? "bg-[var(--accent)] text-[var(--on)] shadow-sm"
                    : "bg-[var(--slot)]/70 text-[var(--ink-secondary)] hover:bg-[var(--slot-hover)] hover:text-[var(--ink)]",
                )}
              >
                <Icon size={17} />
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
