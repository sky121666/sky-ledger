import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { ChevronRight, Search } from "lucide-react"
import { PageTopBar } from "@/components/bento"
import { cn } from "@/lib/utils"
import { Button, Card, EmptyState, Input } from "@/components/ui"
import { hub, searchTarget, searchTools, type ToolEntry } from "./catalog"

export function ToolHub() {
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const matches = searchTools(query)
  const featured = matches.filter(({ key }) => ["insights", "cards", "plans", "bank"].includes(key))
  const rest = matches.filter((item) => !featured.includes(item))
  const groups = new Set(rest.map((item) => item.group))

  return (
    <>
      <PageTopBar title={hub.label}>
        <div className="relative w-[min(360px,calc(100vw-32px))]">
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
      </PageTopBar>
      {matches.length ? (
        <div className="grid gap-5">
          <span role="status" className="sr-only">找到 {matches.length} 项功能</span>
          {!!featured.length && (
            <section aria-label="常用功能" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {featured.map((item) => (
                <Card key={item.key} className="min-w-0 rounded-[var(--radius-card)] p-1">
                  <ToolLink item={item} query={query} featured />
                </Card>
              ))}
            </section>
          )}
          {Array.from(groups, (group) => (
            <section key={group} aria-label={group}>
              <h2 className="mb-2 ml-1 text-[14px] font-semibold text-[var(--ink-secondary)]">{group}</h2>
              <Card className="grid grid-cols-1 gap-1 rounded-[var(--radius-card)] p-1.5 md:grid-cols-2">
                {rest.filter((item) => item.group === group).map((item) => <ToolLink key={item.key} item={item} query={query} />)}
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

function ToolLink({ item, query, featured }: { item: ToolEntry; query: string; featured?: boolean }) {
  const { Icon, key, label, hint } = item
  return (
    <div className="h-full min-w-0 p-0.5">
      <Link to={searchTarget(item, query)} aria-label={label} aria-describedby={`hint-${key}`}
        className={cn("flex h-full gap-3 rounded-[var(--radius-slot)] px-3 py-3.5 no-underline outline-none transition-colors hover:bg-[var(--slot)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] max-md:py-2.5",
          featured ? "flex-col items-start" : "items-center")}>
        <span className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-slot)] bg-[var(--slot)] text-[var(--ink-secondary)]">
          <Icon size={19} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[var(--ink)]">{label}</span>
          <span id={`hint-${key}`} className="mt-0.5 block text-[12.5px] text-[var(--muted)]">{hint}</span>
        </span>
        {!featured && <ChevronRight className="shrink-0 text-[var(--muted)]" size={15} aria-hidden />}
      </Link>
    </div>
  )
}
