import { useEffect, useId, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

type SettingsSectionFoldProps = {
  title: string
  sub?: string
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  lazyMount?: boolean
  children: ReactNode
}

export function SettingsSectionFold({
  title, sub, open, defaultOpen = false, onOpenChange, lazyMount, children,
}: SettingsSectionFoldProps) {
  const panelId = useId()
  const [localOpen, setLocalOpen] = useState(defaultOpen)
  const expanded = open ?? localOpen
  const [hasOpened, setHasOpened] = useState(expanded)

  useEffect(() => {
    if (expanded) setHasOpened(true)
  }, [expanded])

  function toggle() {
    if (open === undefined) setLocalOpen(!expanded)
    onOpenChange?.(!expanded)
  }

  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={toggle}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] px-4 py-3",
          "text-left text-[var(--ink)] transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)] motion-safe:active:scale-[0.99]",
        )}
      >
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold">{title}</span>
          {sub && <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">{sub}</span>}
        </span>
        <ChevronDown size={16} aria-hidden="true" className={cn(
          "shrink-0 text-[var(--muted)] motion-safe:transition-transform", expanded && "rotate-180",
        )} />
      </button>
      <div id={panelId} hidden={!expanded} className={expanded ? "flex flex-col gap-4" : "hidden"}>
        {(!lazyMount || expanded || hasOpened) && children}
      </div>
    </>
  )
}
