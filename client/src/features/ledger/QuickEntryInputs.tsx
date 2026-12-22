import { useMemo, useRef, useState, type Ref } from "react"
import { Plus, X } from "lucide-react"
import { Button, DatePicker, Input } from "@/components/ui"
import { evalMoneyCents, formatMoney, hasArithmeticOp, todayISO } from "@/core"
import { cn } from "@/lib/utils"
import type { Tag } from "@/types/api"
import { parseTags } from "./api"
import { MobileExpressionControls } from "./MobileExpressionControls"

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
        <DatePicker value={value} onChange={onChange} ariaLabel="业务日期" />
      </div>
      {([["今天", today], ["昨天", yesterday]] as const).map(([label, iso]) => (
        <button
          key={label}
          type="button"
          aria-pressed={value === iso}
          onClick={() => onChange(iso)}
          className={cn(
            "h-9 shrink-0 cursor-pointer rounded-xl px-2.5 text-[12px] font-medium transition-colors",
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
        className="h-9 min-w-[140px] flex-1 text-[13.5px]"
      />
    </div>
  )
}

export function AmountInputBox({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const preview = useMemo(() => {
    if (!hasArithmeticOp(value)) return null
    try {
      return { ok: true as const, text: formatMoney(evalMoneyCents(value)) }
    } catch {
      return { ok: false as const, text: "算式无效" }
    }
  }, [value])

  const insertOperator = (operator: "+" | "-") => {
    const input = inputRef.current
    const start = input?.selectionStart ?? value.length
    const end = input?.selectionEnd ?? value.length
    const next = `${value.slice(0, start)}${operator}${value.slice(end)}`
    onChange(next)
    input?.focus()
    window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      const caret = start + operator.length
      inputRef.current?.setSelectionRange(caret, caret)
    })
  }

  return (
    <div className="rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/65 px-4 py-2.5 md:py-3">
      <div className="flex items-baseline gap-1.5">
        <span className="text-[24px] font-medium text-[var(--muted)]">¥</span>
        <input
          ref={inputRef}
          inputMode="decimal"
          enterKeyHint="done"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0.00"
          aria-label="金额（元）"
          className="w-full min-w-0 bg-transparent text-[40px] leading-[1.1] font-bold tracking-[-0.04em] tabular-nums text-[var(--ink)] outline-none placeholder:text-[var(--muted)]/45"
        />
      </div>
      <MobileExpressionControls value={value} onInsert={insertOperator} />
      {preview && (
        <div
          className={`mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ${
            preview.ok
              ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
              : "bg-[var(--danger-soft)] text-[var(--danger)]"
          }`}
        >
          {preview.ok ? `= ${preview.text}` : preview.text}
        </div>
      )}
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

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {selected.map((name) => (
        <Button
          key={name}
          aria-pressed={true}
          variant="accent"
          size="sm"
          onClick={() => toggle(name)}
          className="h-7 rounded-full px-2.5 text-[12px]"
        >
          <span>#{name}</span>
          <X size={11} />
        </Button>
      ))}
      {suggestions.map((tag) => (
        <Button
          key={tag.id}
          aria-pressed={false}
          variant="soft"
          size="sm"
          onClick={() => toggle(tag.name)}
          className="h-7 rounded-full px-2.5 text-[12px] text-[var(--muted)]"
        >
          #{tag.name}
        </Button>
      ))}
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
          className="h-7 w-24 rounded-full px-2.5 text-[12px]"
        />
        {draft.trim() && (
          <Button
            variant="icon"
            size="icon-sm"
            aria-label="确认标签"
            onClick={() => addDraft(draft)}
            className="h-7 w-7"
          >
            <Plus size={13} />
          </Button>
        )}
      </div>
    </div>
  )
}
