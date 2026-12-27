import { useState, type Ref } from "react"
import { Plus, X } from "lucide-react"
import { resolveTagColors } from "@/components/bento"
import { Button, DatePicker, Input } from "@/components/ui"
import { todayISO } from "@/core"
import { cn } from "@/lib/utils"
import type { Tag } from "@/types/api"
import { parseTags } from "./api"

function yesterdayISO(): string {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function QuickDateRow({
  value,
  onChange,
  remark,
  remarkRef,
  onRemarkChange,
}: {
  value: string
  onChange: (iso: string) => void
  remark: string
  remarkRef?: Ref<HTMLInputElement>
  onRemarkChange: (v: string) => void
}) {
  const today = todayISO()
  const yesterday = yesterdayISO()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-[138px] shrink-0">
        <DatePicker value={value} onChange={onChange} ariaLabel="业务日期" className="h-9 rounded-[var(--radius-slot)] border-transparent max-md:h-9" />
      </div>
      {([["今天", today], ["昨天", yesterday]] as const).map(([label, iso]) => (
        <button
          key={label}
          type="button"
          aria-pressed={value === iso}
          onClick={() => onChange(iso)}
          className={cn(
            "h-9 shrink-0 cursor-pointer rounded-[var(--radius-chip)] px-2.5 text-[12px] font-medium motion-safe:transition-colors",
            value === iso
              ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
              : "bg-[var(--slot)] text-[var(--muted)] hover:text-[var(--ink)]",
          )}
        >
          {label}
        </button>
      ))}
      <Input
        ref={remarkRef}
        value={remark}
        onChange={(e) => onRemarkChange(e.target.value)}
        placeholder="备注（选填）"
        aria-label="备注"
        className="h-9 min-w-[140px] flex-1 rounded-[var(--radius-slot)] border-transparent text-[13.5px] max-md:h-9"
      />
    </div>
  )
}

export function TagChipPicker({
  existingTags,
  selected,
  onChange,
}: {
  existingTags: Tag[]
  selected: string[]
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState("")

  const addDraft = (raw: string) => {
    const items = parseTags(raw)
    if (!items.length) return
    onChange(Array.from(new Set([...selected, ...items])))
    setDraft("")
  }

  const toggle = (name: string) => {
    onChange(selected.includes(name) ? selected.filter((t) => t !== name) : [...selected, name])
  }

  const suggestions = existingTags.filter((t) => !selected.includes(t.name)).slice(0, 5)
  const colorByName = new Map(existingTags.map((t) => [t.name, t.color]))

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {selected.map((name) => {
        const tint = resolveTagColors(colorByName.get(name))
        return (
          <Button
            key={name}
            aria-pressed={true}
            variant={tint ? null : "accent"}
            size="sm"
            onClick={() => toggle(name)}
            style={tint}
            className={cn("h-7 gap-1.5 rounded-[var(--radius-chip)] px-2.5 text-[12px]", tint && "border font-medium")}
          >
            {tint && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: tint.color }} />}
            <span>#{name}</span>
            <X size={11} />
          </Button>
        )
      })}
      {suggestions.map((tag) => {
        const tint = resolveTagColors(tag.color)
        return (
          <Button
            key={tag.id}
            aria-pressed={false}
            variant={tint ? null : "soft"}
            size="sm"
            onClick={() => toggle(tag.name)}
            style={tint}
            className={cn("h-7 gap-1.5 rounded-[var(--radius-chip)] px-2.5 text-[12px]", tint ? "border font-medium" : "text-[var(--muted)]")}
          >
            {tint && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: tint.color }} />}
            #{tag.name}
          </Button>
        )
      })}
      <div className="flex flex-none items-center gap-1">
        <Input
          value={draft}
          onChange={(e) => {
            const v = e.target.value
            if (/[,，]$/.test(v)) addDraft(v)
            else setDraft(v)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && draft.trim()) {
              e.preventDefault()
              addDraft(draft)
            }
          }}
          onBlur={() => {
            if (draft.trim()) addDraft(draft)
          }}
          placeholder="+ 标签"
          aria-label="标签"
          className="h-7 w-24 rounded-[var(--radius-slot)] border-transparent px-2.5 text-[12px] max-md:h-7"
        />
        {draft.trim() && (
          <Button
            variant="icon"
            size="icon-sm"
            aria-label="确认标签"
            onClick={() => addDraft(draft)}
            className="h-7 w-7 rounded-[var(--radius-chip)] max-md:h-7 max-md:w-7"
          >
            <Plus size={13} />
          </Button>
        )}
      </div>
    </div>
  )
}
