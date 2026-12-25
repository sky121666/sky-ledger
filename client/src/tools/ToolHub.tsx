import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { Pin, Search } from "lucide-react"
import { PageTopBar } from "@/components/bento"
import { Button, Card, EmptyState, Input } from "@/components/ui"
import { defaultPreferences, notify, useApp } from "@/core"
import { hapticTap } from "@/lib/haptics"
import { useIsMobile } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { isBookMember } from "@/platform/bookSession"
import { hub, isAiTool, searchTarget, searchTools, tools } from "./catalog"
import { SearchToolRow, ToolTile } from "./ToolTile"

const MAX_PINNED = 8
const TOOL_GRID_CLASS = "grid grid-cols-4 gap-x-1 gap-y-1.5 md:grid-cols-3 md:gap-1.5 lg:grid-cols-4"

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function mergeHiddenPinned(rawPinned: readonly string[], nextVisible: readonly string[], hiddenSet: ReadonlySet<string>): string[] {
  if (!hiddenSet.size) return [...nextVisible]
  const out = [...nextVisible]
  for (let i = 0; i < rawPinned.length && out.length < MAX_PINNED; i++) {
    const key = rawPinned[i]
    if (!hiddenSet.has(key) || out.includes(key)) continue
    out.splice(Math.min(i, out.length), 0, key)
  }
  return out
}

export function ToolHub() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const { prefs, update } = useApp()
  const canEdit = !isBookMember()
  const [query, setQuery] = useState("")
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<string[]>([])

  const aiEnabled = prefs.ai_enabled !== false
  const searching = query.trim().length > 0
  const matches = searchTools(query).filter((item) => aiEnabled || !isAiTool(item.key))
  const groups = Array.from(new Set(matches.map((item) => item.group)))

  const rawPinned = (prefs.pinned_tools ?? defaultPreferences.pinned_tools).filter((key) =>
    tools.some((item) => item.key === key),
  )
  const hiddenPinned = rawPinned.filter((key) => !aiEnabled && isAiTool(key))
  const hiddenPinnedSet = new Set(hiddenPinned)
  const savedPinned = rawPinned.filter((key) => !hiddenPinnedSet.has(key))
  const activePinnedKeys = editing ? draft : savedPinned
  const pinnedSet = new Set(activePinnedKeys)
  const pinnedItems = activePinnedKeys.flatMap((key) => tools.filter((item) => item.key === key))
  const atLimit = activePinnedKeys.length >= MAX_PINNED

  const startEdit = () => {
    hapticTap("light")
    setDraft(savedPinned)
    setEditing(true)
  }
  const cancelEdit = () => {
    hapticTap("light")
    setEditing(false)
  }
  const commitEdit = () => {
    hapticTap("light")
    if (!sameList(draft, savedPinned)) {
      update({ pinned_tools: mergeHiddenPinned(rawPinned, draft, hiddenPinnedSet) })
    }
    setEditing(false)
  }
  const togglePinned = (key: string) => {
    hapticTap("light")
    if (draft.includes(key)) {
      setDraft((prev) => prev.filter((item) => item !== key))
      return
    }
    if (draft.length >= MAX_PINNED) {
      notify(`最多固定 ${MAX_PINNED} 项常用功能`)
      return
    }
    setDraft((prev) => [...prev, key])
  }

  const searchBox = (
    <div className={cn("relative", isMobile ? "mb-2.5 w-full" : "w-[320px]")}>
      <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]" />
      <Input
        type="search" aria-label="搜索功能" placeholder="搜索功能，如对账、报销、月报"
        className="rounded-[var(--radius-slot)] bg-[var(--card)] pl-10"
        value={query}
        onChange={(event) => {
          const next = event.target.value
          setQuery(next)
          if (next.trim() && editing) setEditing(false)
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) navigate(searchTarget(matches[0], query))
        }}
      />
    </div>
  )

  return (
    <>
      {isMobile ? <PageTopBar title={hub.label} /> : <PageTopBar title={hub.label}>{searchBox}</PageTopBar>}
      {isMobile && searchBox}
      {matches.length ? (
        <div className="grid gap-2.5 md:gap-3">
          <span role="status" className="sr-only">找到 {matches.length} 项功能</span>
          {searching ? (
            <Card className="divide-y divide-[var(--edge)]/70 overflow-hidden rounded-[var(--radius-card)] p-1.5 max-md:p-1.5">
              {matches.map((item) => <SearchToolRow key={item.key} item={item} query={query} />)}
            </Card>
          ) : (
            <>
              <section aria-label="常用功能">
                <Card className="rounded-[var(--radius-card)] p-2.5 max-md:p-2.5 md:p-3.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-1.5">
                      <Pin size={13} strokeWidth={2} aria-hidden className="text-[var(--accent-ink)]" />
                      <h2 className="text-[13px] font-semibold text-[var(--ink-secondary)]">常用功能</h2>
                      {editing && (
                        <span className="ml-0.5 text-[12px] font-medium tabular-nums text-[var(--muted)]">
                          {activePinnedKeys.length}/{MAX_PINNED}
                        </span>
                      )}
                    </div>
                    {canEdit && (editing ? (
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="ghost" onClick={cancelEdit} className="h-7 px-2.5 text-[12px]">取消</Button>
                        <Button size="sm" variant="primary" onClick={commitEdit} className="h-7 px-3 text-[12px]">完成</Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={startEdit} className="h-7 px-2.5 text-[12px] text-[var(--accent-ink)]">编辑</Button>
                    ))}
                  </div>
                  {editing && (
                    <p className="mb-1.5 px-1 text-[12px] text-[var(--muted)]">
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
                          onEditAction={editing ? () => togglePinned(item.key) : undefined}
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
                        <Button size="sm" variant="ghost" onClick={startEdit} className="h-7 px-2.5 text-[12px] text-[var(--accent-ink)]">去添加</Button>
                      )}
                    </div>
                  )}
                </Card>
              </section>
              <div data-tool-catalog className="grid gap-2.5 md:gap-3">
                {groups.map((group) => {
                  const items = matches.filter((item) => item.group === group)
                  return (
                    <section key={group} aria-label={group}>
                      <Card className="rounded-[var(--radius-card)] p-2.5 max-md:p-2.5 md:p-3.5">
                        <h2 className="mb-1.5 px-1 text-[13px] font-semibold text-[var(--ink-secondary)]">{group}</h2>
                        <div className={TOOL_GRID_CLASS}>
                          {items.map((item) => {
                            const isPinned = pinnedSet.has(item.key)
                            return (
                              <ToolTile
                                key={item.key}
                                item={item}
                                query={query}
                                pinned={isPinned}
                                atLimit={atLimit}
                                editAction={editing ? (isPinned ? "pinned" : "add") : undefined}
                                onEditAction={editing ? () => togglePinned(item.key) : undefined}
                              />
                            )
                          })}
                        </div>
                      </Card>
                    </section>
                  )
                })}
              </div>
            </>
          )}
        </div>
      ) : (
        <EmptyState kind="no-results" title="没有匹配的功能" action={<Button onClick={() => setQuery("")}>清空搜索</Button>} />
      )}
    </>
  )
}
