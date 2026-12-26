import { useEffect, useRef, useState, type ReactNode } from "react"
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
  attachmentCount,
  renderAttachments,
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
  attachmentCount?: number
  renderAttachments?: (open: boolean) => ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)
  const hasExtra = tags.length > 0 || Boolean(excludeFromStats) || (attachmentCount ?? 0) > 0
  const extraOpen = manualOpen ?? hasExtra
  const remarkRef = useRef<HTMLInputElement>(null)
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches === true)
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)")
    const onChange = () => setMobile(query.matches)
    onChange()
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])
  useEffect(() => {
    if (!mobile || !expanded) return
    // 抽屉正文高度已扣除固定底栏与键盘。只挪动该容器，不滚动背景页面或主动唤起键盘。
    let cancelled = false
    const positionRemark = () => {
      if (cancelled) return
      const field = remarkRef.current
      const body = field?.closest<HTMLElement>('[data-slot="dialog-content"] > .overflow-y-auto')
      if (!field || !body) return
      const visible = body.getBoundingClientRect()
      const target = field.getBoundingClientRect()
      const padding = Math.min(12, Math.max(0, (visible.height - target.height) / 2))
      const delta = target.bottom + padding - visible.bottom
      if (delta > 0) body.scrollTop += delta
    }
    const frame = window.requestAnimationFrame(() => {
      // 展开首帧可滚动高度仍为零，过早写入 scrollTop 会被浏览器截断。
      const transitions = remarkRef.current?.closest(".collapse-grid")?.getAnimations?.()
      if (transitions?.length) void Promise.allSettled(transitions.map((item) => item.finished)).then(positionRemark)
      else positionRemark()
    })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
    }
  }, [expanded, mobile])
  const today = todayISO()
  const summary = [
    occurredOn === today ? "今天" : occurredOn,
    remark.trim() ? "有备注" : "无备注",
    tags.length ? `${tags.length} 个标签` : "无标签",
    ...((attachmentCount ?? 0) > 0 ? [`${attachmentCount} 个附件`] : []),
    ...(excludeFromStats ? ["不计统计"] : []),
  ].join(" · ")
  const dateRow = <QuickDateRow value={occurredOn} onChange={onDateChange} remark={remark} remarkRef={remarkRef} onRemarkChange={onRemarkChange} />
  const extras = (
    <>
      <TagChipPicker existingTags={existingTags} selected={tags} onChange={onTagsChange} />
      {renderAttachments?.(mobile ? expanded : extraOpen)}
      {onExcludeChange && (
        <label className="flex items-center justify-between gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)]/70 px-3 py-2 text-[12.5px]">
          <span className="font-medium text-[var(--ink-secondary)]">不计入收支统计</span>
          <Switch checked={Boolean(excludeFromStats)} onCheckedChange={onExcludeChange} aria-label="不计入收支统计" />
        </label>
      )}
    </>
  )
  const extraSummary = [
    tags.length ? tags.slice(0, 3).map((tag) => "#" + tag).join(" ") : "无标签",
    ...((attachmentCount ?? 0) > 0 ? [`${attachmentCount} 个附件`] : renderAttachments ? ["可附票据"] : []),
    ...(excludeFromStats ? ["不计统计"] : []),
  ].join(" · ")
  return (
    <>
      {!mobile ? (
        <div className="grid min-w-0 gap-3">
          {dateRow}
          <div className="min-w-0">
            <button type="button" aria-expanded={extraOpen} onClick={() => setManualOpen(!extraOpen)}
              className="flex min-h-9 w-full cursor-pointer items-center justify-between rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-left text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">
              <span className="shrink-0">{extraOpen ? "收起标签与统计" : "标签与统计选项"}</span>
              <span className="ml-3 min-w-0 truncate text-[11.5px] font-normal" aria-hidden>{extraSummary}</span>
              <ChevronDown size={15} strokeWidth={1.75} className={cn("ml-2 shrink-0 motion-safe:transition-transform", extraOpen && "rotate-180")} />
            </button>
            <div className="collapse-grid motion-reduce:transition-none" data-open={extraOpen} inert={!extraOpen} aria-hidden={!extraOpen}>
              <div className="collapse-grid-inner">
                <div className="grid gap-2.5 pt-2">{extras}</div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="min-w-0">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => {
              setMounted(true)
              setExpanded((value) => !value)
            }}
            className="flex min-h-10 w-full items-center justify-between rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-left text-[12.5px] font-medium text-[var(--muted)] outline-none motion-safe:transition-colors hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <span>{expanded ? "收起更多设置" : "更多设置"}</span>
            <span className="ml-3 min-w-0 truncate text-[11.5px] font-normal text-[var(--muted)]/80">{summary}</span>
            <ChevronDown size={15} className={cn("ml-2 shrink-0 motion-safe:transition-transform", expanded && "rotate-180")} />
          </button>
          <div className="collapse-grid motion-reduce:transition-none" data-open={expanded} inert={!expanded} aria-hidden={!expanded}>
            <div className="collapse-grid-inner">
              {mounted && <div className="mt-2 rounded-[var(--radius-slot)] bg-[var(--slot)]/65 p-2.5"><div className="grid gap-3">{dateRow}{extras}</div></div>}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
