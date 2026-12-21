import { useEffect, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Switch } from "@/components/ui"
import { cn } from "@/lib/utils"
import { todayISO } from "@/core"
import type { Tag } from "@/types/api"
import { QuickDateRow, TagChipPicker } from "./QuickEntryInputs"

export function QuickEntryDetails({
  occurredOn,
  onDateChange,
  remark,
  onRemarkChange,
  tags,
  existingTags,
  onTagsChange,
  excludeFromStats,
  onExcludeChange,
}: {
  occurredOn: string
  onDateChange: (value: string) => void
  remark: string
  onRemarkChange: (value: string) => void
  tags: string[]
  existingTags: Tag[]
  onTagsChange: (value: string[]) => void
  excludeFromStats?: boolean
  onExcludeChange?: (value: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches === true)
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const onChange = () => setMobile(query.matches)
    onChange()
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  const today = todayISO()
  const summary = [
    occurredOn === today ? "今天" : occurredOn,
    remark.trim() ? "有备注" : "无备注",
    tags.length ? `${tags.length} 个标签` : "无标签",
    ...(excludeFromStats ? ["不计统计"] : []),
  ].join(" · ")
  const fields = (
    <div className="grid gap-3">
      <QuickDateRow value={occurredOn} onChange={onDateChange} remark={remark} onRemarkChange={onRemarkChange} />
      <TagChipPicker existingTags={existingTags} selected={tags} onChange={onTagsChange} />
      {onExcludeChange && (
        <label className="flex items-center justify-between gap-3 rounded-xl bg-[var(--slot)]/70 px-3 py-2 text-[12.5px]">
          <span className="font-medium text-[var(--ink-secondary)]">不计入收支统计</span>
          <Switch checked={Boolean(excludeFromStats)} onCheckedChange={onExcludeChange} aria-label="不计入收支统计" />
        </label>
      )}
    </div>
  )
  return (
    <>
      {!mobile ? fields : (
        <>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="flex min-h-10 w-full items-center justify-between rounded-xl bg-[var(--slot)] px-3 text-left text-[12.5px] font-medium text-[var(--muted)] outline-none transition-colors hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <span>{expanded ? "收起更多设置" : "更多设置"}</span>
            <span className="ml-3 min-w-0 truncate text-[11.5px] font-normal text-[var(--muted)]/80">{summary}</span>
            <ChevronDown size={15} className={cn("ml-2 shrink-0 transition-transform", expanded && "rotate-180")} />
          </button>
          {expanded && <div className="mt-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/45 p-2.5">{fields}</div>}
        </>
      )}
    </>
  )
}
