import { Button, Card } from "@/components/ui"
import type { ToolEntry } from "./catalog"
import { ToolTile } from "./ToolTile"

export const MAX_PINNED = 8
export const TOOL_GRID_CLASS = "grid grid-cols-4 gap-x-0.5 gap-y-2.5 px-1 md:grid-cols-3 md:gap-1.5 md:px-0 lg:grid-cols-4"

export function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export function mergeHiddenPinned(rawPinned: readonly string[], nextVisible: readonly string[], hiddenSet: ReadonlySet<string>): string[] {
  if (!hiddenSet.size) return [...nextVisible]
  const out = [...nextVisible]
  for (let i = 0; i < rawPinned.length && out.length < MAX_PINNED; i++) {
    const key = rawPinned[i]
    if (!hiddenSet.has(key) || out.includes(key)) continue
    out.splice(Math.min(i, out.length), 0, key)
  }
  return out
}

export function PinnedToolsSection({
  canEdit,
  editing,
  pinnedItems,
  activeCount,
  query,
  onStartEdit,
  onCancelEdit,
  onCommitEdit,
  onTogglePinned,
}: {
  canEdit: boolean
  editing: boolean
  pinnedItems: ToolEntry[]
  activeCount: number
  query: string
  onStartEdit: () => void
  onCancelEdit: () => void
  onCommitEdit: () => void
  onTogglePinned: (key: string) => void
}) {
  return (
    <section aria-label="常用功能">
      <Card className="rounded-[var(--radius-card)] p-3 max-md:px-2.5 max-md:py-3 md:p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2 px-2">
          <div className="flex items-center gap-1.5">
            <h2 className="text-[13px] font-semibold text-[var(--ink)]">常用功能</h2>
            {editing && (
              <span className="ml-0.5 text-[12px] font-medium tabular-nums text-[var(--muted)]">
                {activeCount}/{MAX_PINNED}
              </span>
            )}
          </div>
          {canEdit && (editing ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={onCancelEdit} className="h-7 px-2.5 text-[12px]">取消</Button>
              <Button size="sm" variant="primary" onClick={onCommitEdit} className="h-7 px-3 text-[12px]">完成</Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={onStartEdit} className="h-7 px-2.5 text-[12px] text-[var(--accent-ink)]">编辑</Button>
          ))}
        </div>
        {editing && (
          <p className="mb-2 px-2 text-[12px] text-[var(--muted)]">
            点右上角移除，或在下方分类点击添加到常用（最多 {MAX_PINNED} 项）
          </p>
        )}
        {pinnedItems.length ? (
          <div className={TOOL_GRID_CLASS}>
            {pinnedItems.map((item) => (
              <ToolTile
                key={item.key}
                item={item}
                query={query}
                featured
                hintPrefix="pinned-hint"
                editAction={editing ? "remove" : undefined}
                onEditAction={editing ? () => onTogglePinned(item.key) : undefined}
              />
            ))}
          </div>
        ) : editing ? (
          <div className="rounded-[var(--radius-slot)] border border-dashed border-[var(--edge-strong)] px-3 py-4 text-center text-[12.5px] text-[var(--muted)]">
            点击下方任意工具上的 + 添加到常用
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)]/60 px-3 py-2.5 text-[12.5px] text-[var(--muted)]">
            <span>暂未固定常用功能</span>
            {canEdit && (
              <Button size="sm" variant="ghost" onClick={onStartEdit} className="h-7 px-2.5 text-[12px] text-[var(--accent-ink)]">去添加</Button>
            )}
          </div>
        )}
      </Card>
    </section>
  )
}
