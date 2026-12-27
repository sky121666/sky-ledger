import { Loader2 } from "lucide-react"

export function AiRecognizeCategoryChip({
  name,
  creating,
  onCreate,
}: {
  name: string
  creating: boolean
  onCreate: () => void
}) {
  return (
    <div className="flex items-center gap-2 px-0.5">
      <button
        type="button"
        disabled={creating}
        onClick={onCreate}
        className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--accent-soft)]/70 px-2.5 py-1 text-xs font-medium text-[var(--accent-ink)] motion-safe:transition-colors hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {creating && <Loader2 size={12} strokeWidth={1.75} className="animate-spin" aria-hidden="true" />}
        <span>{creating ? `正在新建「${name}」分类…` : `+ 新建「${name}」分类`}</span>
      </button>
    </div>
  )
}
