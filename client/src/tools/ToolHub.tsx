import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ChevronRight, Search } from "lucide-react"
import { PageTopBar } from "@/components/bento"
import { Button, Card, EmptyState, Input } from "@/components/ui"
import { hapticTap } from "@/lib/haptics"
import { useIsMobile } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"
import { hub, searchTarget, searchTools, type ToolEntry } from "./catalog"

const SHORT_LABELS: Partial<Record<ToolEntry["key"], string>> = {
  bank: "银行对账",
  shopping: "小票识别",
  rules: "分类规则",
  sharing: "报销分摊",
}

export function ToolHub() {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const [query, setQuery] = useState("")
  const searching = query.trim().length > 0
  const matches = searchTools(query)
  const groups = Array.from(new Set(matches.map((item) => item.group)))

  const searchBox = (
    <div className={cn("relative", isMobile ? "mb-4 w-full" : "w-[320px]")}>
      <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]" />
      <Input
        type="search" aria-label="搜索功能" placeholder="搜索功能，如对账、报销、月报"
        className="rounded-[var(--radius-slot)] bg-[var(--card)] pl-10"
        value={query} onChange={(event) => setQuery(event.target.value)}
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
        <div className="grid gap-3.5 md:gap-4">
          <span role="status" className="sr-only">找到 {matches.length} 项功能</span>
          {searching ? (
            <Card className="divide-y divide-[var(--edge)]/70 overflow-hidden rounded-[var(--radius-card)] p-1.5">
              {matches.map((item) => <SearchToolRow key={item.key} item={item} query={query} />)}
            </Card>
          ) : (
            groups.map((group) => {
              const items = matches.filter((item) => item.group === group)
              const featured = group === "常用功能"
              return (
                <section key={group} aria-label={group}>
                  <Card className="rounded-[var(--radius-card)] p-3.5 md:p-4">
                    <h2 className="mb-2.5 px-1 text-[13px] font-semibold text-[var(--ink-secondary)]">{group}</h2>
                    <div className="grid grid-cols-4 gap-x-1 gap-y-2.5 md:grid-cols-3 md:gap-1.5 lg:grid-cols-4">
                      {items.map((item) => (
                        <ToolTile key={item.key} item={item} query={query} featured={featured} />
                      ))}
                    </div>
                  </Card>
                </section>
              )
            })
          )}
        </div>
      ) : (
        <EmptyState kind="no-results" title="没有匹配的功能" action={<Button onClick={() => setQuery("")}>清空搜索</Button>} />
      )}
    </>
  )
}

function ToolTile({ item, query, featured }: { item: ToolEntry; query: string; featured: boolean }) {
  const { Icon, key, label, hint } = item
  const shortLabel = SHORT_LABELS[key] ?? label
  return (
    <Link to={searchTarget(item, query)} aria-label={label} aria-describedby={`hint-${key}`}
      onClick={() => hapticTap("light")}
      className="flex min-w-0 flex-col items-center rounded-[var(--radius-slot)] px-1 py-2 text-center no-underline outline-none transition-[background-color,scale] duration-150 [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] motion-safe:active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:flex-row md:items-center md:gap-3 md:px-3 md:py-2.5 md:text-left md:active:scale-[0.99]">
      <span className={cn("grid size-11 shrink-0 place-items-center rounded-[13px] md:size-9 md:rounded-[var(--radius-slot)]",
        featured ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]" : "bg-[var(--slot)] text-[var(--ink-secondary)]")}>
        <Icon size={20} strokeWidth={1.75} aria-hidden className="md:size-[18px]" />
      </span>
      <span className="mt-1.5 w-full min-w-0 md:mt-0 md:flex-1">
        <span className="block truncate text-[11.5px] font-medium leading-[1.35] text-[var(--ink)] md:hidden">{shortLabel}</span>
        <span className="hidden truncate text-[13.5px] font-semibold text-[var(--ink)] md:block">{label}</span>
        <span id={`hint-${key}`} className="mt-0.5 hidden truncate text-[12px] text-[var(--muted)] md:block">{hint}</span>
      </span>
    </Link>
  )
}

function SearchToolRow({ item, query }: { item: ToolEntry; query: string }) {
  const { Icon, key, label, hint } = item
  return (
    <Link to={searchTarget(item, query)} aria-label={label} aria-describedby={`hint-${key}`}
      onClick={() => hapticTap("light")}
      className="flex items-center gap-3 rounded-[var(--radius-slot)] px-3 py-2.5 no-underline outline-none transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)] active:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
      <span className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-slot)] bg-[var(--slot)] text-[var(--ink-secondary)]">
        <Icon size={18} strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-[var(--ink)]">{label}</span>
        <span id={`hint-${key}`} className="mt-0.5 block text-[12px] text-[var(--muted)]">{hint}</span>
      </span>
      <ChevronRight className="shrink-0 text-[var(--muted)]" size={15} aria-hidden />
    </Link>
  )
}
