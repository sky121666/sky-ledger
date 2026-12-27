import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { Search } from "lucide-react"
import { PageTopBar } from "@/components/bento"
import { Button, Card, EmptyState, Input } from "@/components/ui"
import { defaultPreferences, notify, useApp } from "@/core"
import { hapticTap } from "@/lib/haptics"
import { useIsMobile } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { isBookMember } from "@/platform/bookSession"
import { hub, isAiTool, searchTarget, searchTools, tools } from "./catalog"
import { MAX_PINNED, mergeHiddenPinned, PinnedToolsSection, sameList, TOOL_GRID_CLASS } from "./PinnedToolsSection"
import { SearchToolRow, ToolTile } from "./ToolTile"

// 以下入口已有更直接的一级导航、上下文菜单或归位到设置页，功能中心网格不再重复展示（仍可通过搜索与深链访问）。
export const HUB_HIDDEN_KEYS = new Set([
  "liabilities", "splits", "shopping", "books", "devices", "remote", "notifications", "rules",
])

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
  const matches = searchTools(query).filter((item) =>
    (aiEnabled || !isAiTool(item.key)) && (searching || !HUB_HIDDEN_KEYS.has(item.key)),
  )
  const groups = Array.from(new Set(matches.map((item) => item.group)))

  const rawPinned = (prefs.pinned_tools ?? defaultPreferences.pinned_tools).filter((key) =>
    !HUB_HIDDEN_KEYS.has(key) && tools.some((item) => item.key === key),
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
        className="rounded-full bg-[var(--card)] pl-10"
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
              <PinnedToolsSection
                canEdit={canEdit}
                editing={editing}
                pinnedItems={pinnedItems}
                activeCount={activePinnedKeys.length}
                query={query}
                onStartEdit={startEdit}
                onCancelEdit={cancelEdit}
                onCommitEdit={commitEdit}
                onTogglePinned={togglePinned}
              />
              <Card data-tool-catalog className="rounded-[var(--radius-card)] p-3 max-md:px-2.5 max-md:py-3 md:p-3.5">
                {groups.map((group) => {
                  const items = matches.filter((item) => item.group === group)
                  return (
                    <section key={group} aria-label={group} className="mt-3 border-t border-[var(--edge)] pt-3 first:mt-0 first:border-t-0 first:pt-0">
                      <h2 className="mb-2 px-2 text-[12px] font-semibold text-[var(--muted)]">{group}</h2>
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
                    </section>
                  )
                })}
              </Card>
            </>
          )}
        </div>
      ) : (
        <EmptyState kind="no-results" title="没有匹配的功能" action={<Button onClick={() => setQuery("")}>清空搜索</Button>} />
      )}
    </>
  )
}
