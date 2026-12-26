import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import { api } from "@/platform/bridge"
import type { Account, AccountsResponse } from "@/types/api"

const path = "accounts?include_archived=false"
const limit = 6

function isLiability(acc: Account) {
  return acc.type === "credit" || acc.type === "loan"
}

export function RailAccountTree() {
  const { user } = useApp()
  const [expanded, setExpanded] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(false)
  useLayoutEffect(() => {
    if (expanded) return setMounted(true)
    const animations = grid.current?.getAnimations?.()
    if (!animations?.length) return setMounted(false)
    let cancelled = false
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (!cancelled) setMounted(false)
    })
    return () => { cancelled = true }
  }, [expanded])
  const { data } = useQuery<AccountsResponse>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<AccountsResponse>,
    enabled: Boolean(user),
    staleTime: 30_000,
    retry: false,
  })
  const items = data?.items?.filter(acc => !acc.is_archived)
  if (!user || !items?.length) return null

  const visible = items.slice(0, limit)
  if (items.length > limit && visible.every(acc => isLiability(acc) === isLiability(visible[0]))) {
    const other = items.find(acc => isLiability(acc) !== isLiability(visible[0]))
    if (other) visible[limit - 1] = other
  }

  return (
    <section aria-label="我的账户" className="border-t border-[var(--edge)] pt-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}
        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] px-2 text-[11.5px] font-semibold text-[var(--muted)] transition-colors hover:bg-[var(--slot)]/70 hover:text-[var(--ink)]"
      >
        <ChevronRight aria-hidden size={13} className={cn("shrink-0 motion-safe:transition-transform", expanded && "rotate-90")} />
        <span className="flex-1 truncate text-left">账户概览</span>
        <span className="shrink-0 tabular-nums text-[11px] font-medium text-[var(--muted)]">{items.length}</span>
      </button>
      <div ref={grid} className="collapse-grid motion-reduce:transition-none" data-open={expanded} inert={!expanded} aria-hidden={!expanded}>
        <div className="collapse-grid-inner">
          {(expanded || mounted) && (
            <div className="pt-1">
              <AccountGroup title="资产账户" accounts={visible.filter(acc => !isLiability(acc))} />
              <AccountGroup title="信用与负债" accounts={visible.filter(isLiability)} />
              {items.length > limit && (
                <Link to="/accounts" className="block px-3 py-2 text-xs text-[var(--muted)] no-underline hover:text-[var(--ink)]">
                  全部 {items.length} 个账户
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function AccountGroup({ title, accounts }: { title: string; accounts: Account[] }) {
  const [expanded, setExpanded] = useState(true)
  const grid = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(true)
  useLayoutEffect(() => {
    if (expanded) return setMounted(true)
    const animations = grid.current?.getAnimations?.()
    if (!animations?.length) return setMounted(false)
    let cancelled = false
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (!cancelled) setMounted(false)
    })
    return () => { cancelled = true }
  }, [expanded])
  const { pathname, search } = useLocation()
  const selected = pathname === "/accounts" && new URLSearchParams(search).get("account_id")
  if (!accounts.length) return null

  const links = accounts.map(acc => {
    const debt = isLiability(acc) && acc.balance_cents > 0
    return (
      <Link
        key={acc.id}
        to={`/accounts?account_id=${acc.id}`}
        className={cn(
          "flex h-7 items-center gap-2 rounded-[var(--radius-chip)] pr-3 pl-5 text-[12.5px] no-underline transition-colors",
          selected === String(acc.id)
            ? "bg-[var(--slot)] text-[var(--ink)]"
            : "text-[var(--ink-secondary)] hover:bg-[var(--slot)]/80 hover:text-[var(--ink)]",
        )}
      >
        <span aria-hidden className={cn(
          "size-1.5 shrink-0 rounded-full",
          !isLiability(acc) ? "bg-[var(--accent)]" : debt ? "bg-[var(--warn)]" : "bg-[var(--muted)]/50",
        )} />
        <span className="flex-1 truncate">{acc.name}</span>
        <MoneyText
          value={debt ? -acc.balance_cents : acc.balance_cents}
          className={cn(
            "shrink-0 text-right text-[12px] font-medium tabular-nums",
            debt ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]",
          )}
        />
      </Link>
    )
  })

  return (
    <div className="mb-1">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(open => !open)}
        className="flex h-7 w-full cursor-pointer items-center gap-1 px-2 text-[11.5px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]"
      >
        <ChevronRight aria-hidden size={13} className={cn("motion-safe:transition-transform", expanded && "rotate-90")} />
        {title}
      </button>
      <div ref={grid} className="collapse-grid motion-reduce:transition-none" data-open={expanded} inert={!expanded} aria-hidden={!expanded}>
        <div className="collapse-grid-inner">{(expanded || mounted) && links}</div>
      </div>
    </div>
  )
}
