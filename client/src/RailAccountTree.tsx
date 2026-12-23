import { useQuery } from "@tanstack/react-query"
import { ChevronRight } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useState } from "react"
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
      <AccountGroup title="资产账户" accounts={visible.filter(acc => !isLiability(acc))} />
      <AccountGroup title="信用与负债" accounts={visible.filter(isLiability)} />
      {items.length > limit && (
        <Link to="/accounts" className="block px-3 py-2 text-xs text-[var(--muted)] no-underline hover:text-[var(--ink)]">
          全部 {items.length} 个账户
        </Link>
      )}
    </section>
  )
}

function AccountGroup({ title, accounts }: { title: string; accounts: Account[] }) {
  const [expanded, setExpanded] = useState(true)
  const reducedMotion = useReducedMotion()
  const { pathname, search } = useLocation()
  const selected = pathname === "/accounts" && new URLSearchParams(search).get("account_id")
  if (!accounts.length) return null

  const links = accounts.map(acc => (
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
        !isLiability(acc) ? "bg-[var(--accent)]" : acc.balance_cents > 0 ? "bg-[var(--warn)]" : "bg-[var(--muted)]/50",
      )} />
      <span className="flex-1 truncate">{acc.name}</span>
      <MoneyText value={acc.balance_cents} className="shrink-0 text-right text-[12px] font-medium tabular-nums text-[var(--ink-secondary)]" />
    </Link>
  ))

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
      {reducedMotion || typeof Element === "undefined" || !Element.prototype.animate ? expanded && links : (
        <div inert={!expanded}>
          <AnimatePresence initial={false}>
            {expanded && (
              <motion.div
                className="overflow-hidden"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                {links}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}
