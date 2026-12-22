import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ChevronRight, Search } from "lucide-react"
import { Button, Card, EmptyState, Input } from "@/components/ui"
import { hub, searchTarget, searchTools, type ToolEntry } from "./catalog"

export function ToolHub() {
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const matches = searchTools(query)
  const groups = new Set(matches.map((item) => item.group))

  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 max-md:mt-2">
        <h1 className="m-0 text-[26px] font-bold tracking-[-0.035em] max-md:text-[22px]">{hub.label}</h1>
        <div className="relative w-full md:max-w-[360px]">
          <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]" />
          <Input
            type="search" aria-label="搜索功能" placeholder="搜索功能，如对账、报销、月报"
            className="rounded-full bg-[var(--card)] pl-10"
            value={query} onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) navigate(searchTarget(matches[0], query))
            }}
          />
        </div>
      </header>
      {matches.length ? (
        <div className="grid gap-5">
          <span role="status" className="sr-only">找到 {matches.length} 项功能</span>
          {Array.from(groups, (group) => (
            <section key={group} aria-label={group}>
              <h2 className="mb-2 ml-1 text-[14px] font-semibold text-[var(--ink-secondary)]">{group}</h2>
              <Card className="grid grid-cols-1 divide-y divide-[var(--edge)] p-1.5 max-md:p-1 md:grid-cols-3 md:divide-x md:divide-y-0">
                {matches.filter((item) => item.group === group).map((item) => <ToolLink key={item.key} item={item} query={query} />)}
              </Card>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState kind="no-results" title="没有匹配的功能" action={<Button onClick={() => setQuery("")}>清空搜索</Button>} />
      )}
    </>
  )
}

function ToolLink({ item, query }: { item: ToolEntry; query: string }) {
  const { Icon, key, label, hint } = item
  return (
    <div className="min-w-0 p-0.5">
      <Link to={searchTarget(item, query)} aria-label={label} aria-describedby={`hint-${key}`}
        className="flex h-full items-center gap-3 rounded-xl px-3 py-3.5 no-underline outline-none transition-colors hover:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] max-md:py-2.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
          <Icon size={19} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[var(--ink)]">{label}</span>
          <span id={`hint-${key}`} className="mt-0.5 block text-[12.5px] text-[var(--muted)]">{hint}</span>
        </span>
        <ChevronRight className="shrink-0 text-[var(--muted)]" size={15} aria-hidden />
      </Link>
    </div>
  )
}
