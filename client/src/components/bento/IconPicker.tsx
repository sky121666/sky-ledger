import { useState } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { ChevronsUpDown, Pencil, X } from "lucide-react"
import { useIsMobile } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { Button, Popover, PopoverContent, PopoverTrigger, Input } from "@/components/ui"
import { ICON_CATALOG, ICON_GROUPS, resolveIcon, resolveIconBg, resolveIconColor, searchIconCatalog, type IconGroup } from "./EntityIcon"

export function IconPicker({
  value,
  color,
  onChange,
  compact = false,
  ariaLabel = "选择图标",
}: {
  value: string
  color?: string
  onChange: (name: string) => void
  compact?: boolean
  ariaLabel?: string
}) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const [group, setGroup] = useState<IconGroup | "全部">("全部")
  const ActiveIcon = resolveIcon(value)
  const activeMeta = ICON_CATALOG.find((i) => i.name === value)
  const items = searchIconCatalog(q, q.trim() ? "全部" : group)
  const tintStyle = color ? { color: resolveIconColor(value, undefined, color), backgroundColor: resolveIconBg(value, undefined, color) } : undefined

  const trigger = (
    <button
      type="button"
      aria-label={ariaLabel}
      title={compact ? activeMeta?.label || "选择图标" : undefined}
      style={compact ? tintStyle : undefined}
      className={cn(
        "inline-flex cursor-pointer items-center rounded-xl border border-[var(--edge)] bg-[var(--slot)] text-[13.5px] font-medium text-[var(--ink)] transition-colors outline-none hover:border-[var(--edge-strong)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)]",
        compact ? "relative h-10 w-10 shrink-0 justify-center max-md:h-11 max-md:w-11" : "h-10 w-full justify-between gap-2.5 px-3 max-md:h-11",
      )}
    >
      {compact ? (
        <>
          <ActiveIcon size={17} strokeWidth={1.75} />
          <span className="pointer-events-none absolute -right-1 -bottom-1 grid h-4 w-4 place-items-center rounded-full border border-[var(--edge-strong)] bg-[var(--card)] text-[var(--muted)]">
            <Pencil size={8} strokeWidth={2} />
          </span>
        </>
      ) : (
        <>
          <span
            style={tintStyle}
            className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--card)] shadow-[var(--shadow-key)]"
          >
            <ActiveIcon size={14} strokeWidth={1.75} />
          </span>
          <span className="truncate">{activeMeta?.label || value || "选择图标"}</span>
          <ChevronsUpDown size={14} className="ml-auto shrink-0 text-[var(--muted)]" />
        </>
      )}
    </button>
  )
  const body = (
    <>
      <Input
        aria-label="搜索图标"
        placeholder="搜图标，如 奶茶、宠物、高铁、房租"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mb-2 h-9 shrink-0 text-[13px]"
      />
      {!q.trim() && (
        <div className="mb-2 flex shrink-0 flex-wrap gap-1" role="tablist" aria-label="图标分组">
          {(["全部", ...ICON_GROUPS] as const).map((g) => (
            <button
              key={g}
              type="button"
              role="tab"
              aria-selected={group === g}
              onClick={() => setGroup(g)}
              className={cn(
                "cursor-pointer rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-colors",
                group === g
                  ? "bg-[var(--ink)] text-[var(--card)]"
                  : "bg-[var(--slot)] text-[var(--muted)] hover:text-[var(--ink)]",
              )}
            >
              {g}
            </button>
          ))}
        </div>
      )}
      <div className="grid min-h-0 flex-1 max-h-[224px] grid-cols-6 gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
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
                "flex h-10 w-full cursor-pointer items-center justify-center rounded-xl transition-all",
                active
                  ? "bg-[var(--accent)] text-[var(--on)] shadow-sm"
                  : "bg-[var(--slot)]/70 text-[var(--ink-secondary)] hover:bg-[var(--slot-hover)] hover:text-[var(--ink)]",
              )}
            >
              <Icon size={17} strokeWidth={1.75} />
            </button>
          )
        })}
        {!items.length && (
          <div className="col-span-6 py-6 text-center text-[12px] text-[var(--muted)]">没有匹配的图标</div>
        )}
      </div>
    </>
  )

  if (mobile) {
    return (
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-[60] bg-black/36" />
          <Dialog.Content
            aria-describedby={undefined}
            tabIndex={-1}
            onOpenAutoFocus={(e) => {
              e.preventDefault()
              if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true })
            }}
            className="fixed inset-x-0 bottom-0 z-[70] flex max-h-[min(78dvh,calc(100dvh-max(48px,var(--safe-top))-16px))] flex-col rounded-t-[var(--radius-modal)] border-t border-[var(--edge)] bg-[var(--card)] px-5 pt-3 pb-[calc(18px+var(--safe-bottom))] shadow-[var(--shadow-pop)] outline-none"
          >
            <div className="mx-auto h-1 w-9 shrink-0 rounded-full bg-[var(--edge-strong)]" />
            <div className="flex shrink-0 items-center justify-between py-2.5">
              <Dialog.Title className="text-[15.5px] font-semibold text-[var(--ink)]">{ariaLabel}</Dialog.Title>
              <Dialog.Close asChild>
                <Button type="button" variant="icon" size="icon-sm" aria-label="关闭"><X size={16} /></Button>
              </Dialog.Close>
            </div>
            {body}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        collisionPadding={16}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex w-[316px] max-h-[min(360px,var(--radix-popover-content-available-height))] flex-col overflow-hidden p-3"
      >
        {body}
      </PopoverContent>
    </Popover>
  )
}
