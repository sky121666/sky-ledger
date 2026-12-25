import { useLayoutEffect, useState } from "react"
import { Link, Navigate, useLocation, useParams } from "react-router-dom"
import { ArrowLeft, LayoutGrid } from "lucide-react"
import { buttonVariants, EmptyState } from "@/components/ui"
import { useApp } from "@/core"
import { cn } from "@/lib/utils"
import { hub, isAiTool, tools, type ToolEntry } from "./catalog"
import { ToolContent } from "./ToolContent"
import { cleanContext, readOrigin } from "./context"
import { ToolHub } from "./ToolHub"

function legacyRedirect(key: string, search: string): string | null {
  const p = new URLSearchParams(search)
  const tab = p.get("tab")
  if (key === "calendar") {
    const month = p.get("month")
    return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `/ledger?month=${month}` : "/ledger"
  }
  if (key === "networth") return "/accounts?overview=1"
  if (["cashflow", "tags"].includes(key)) {
    const params = new URLSearchParams()
    if (key === "tags") params.set("view", "tags")
    const month = p.get("month")
    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) params.set("month", month)
    if (p.get("period") === "year") params.set("period", "year")
    const qs = params.toString()
    return qs ? `/analytics?${qs}` : "/analytics"
  }
  if (key === "yearly") {
    const year = p.get("year")
    return year && /^\d{4}$/.test(year) && year !== "0000"
      ? `/tools/report?tab=yearly&year=${year}`
      : "/tools/report?tab=yearly"
  }
  if (key === "subscriptions") return "/tools/recurring?tab=subscriptions"
  if (key === "plans") {
    return tab === "subscriptions" ? "/tools/recurring?tab=subscriptions" : "/tools/goals"
  }
  if (key === "installments") return search ? `/tools/liabilities${search}` : "/tools/liabilities"
  if (key === "lendings") {
    const next = new URLSearchParams(p)
    next.set("tab", "lendings")
    return `/tools/liabilities?${next}`
  }
  if (key === "trash") return "/tools/history?tab=trash"
  if (key === "files") return "/ledger"
  if (key === "insights") return "/tools/report"
  if (key === "assets") {
    const target = p.get("view") === "portfolio" ? "/tools/portfolio" : "/tools/fx"
    const accounts = new URLSearchParams()
    for (const id of p.getAll("account")) accounts.append("account", id)
    return accounts.size ? `${target}?${accounts}` : target
  }
  return null
}

export function ToolPage() {
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const key = useParams()["*"]
  const { pathname, search, state } = useLocation()
  const entry = tools.find((tool) => tool.key === key)
  useLayoutEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" })
  }, [pathname])
  if (!tools.length) return <Navigate to="/" replace />
  if (!key) return <ToolHub />
  const redirect = legacyRedirect(key, search)
  if (redirect) return <Navigate to={redirect} replace state={state} />
  if (!entry) return <Navigate to={hub.path} replace />
  if (!aiEnabled && key === "ask" && isAiTool(key)) {
    return (
      <EmptyState
        title="AI 功能已关闭"
        description="开启 AI 功能后即可使用智能查账。"
        action={<Link to="/settings?section=ai-provider" className={buttonVariants({ variant: "primary" })}>前往 AI 设置</Link>}
      />
    )
  }
  return <ToolFrame key={entry.key} entry={entry} />
}

function ToolFrame({ entry }: { entry: ToolEntry }) {
  const { pathname, search, state } = useLocation()
  // 同一工具内切换交易或账户时，保留组件状态和进入工具时的返回地址。
  const [origin] = useState(() => readOrigin(state))
  const params = new URLSearchParams(search)
  const clean = cleanContext(params)
  const linkStyle = cn(buttonVariants({ variant: "ghost", size: "sm", className: "h-7 rounded-[var(--radius-chip)] px-2 text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)] no-underline max-md:h-9" }))
  return (
    <>
      <nav aria-label="功能导航" className="mb-2 -ml-2 flex flex-wrap items-center gap-0.5 print:hidden">
        {origin && <Link to={origin.to} replace className={linkStyle}><ArrowLeft size={15} />返回{origin.label}</Link>}
        {origin && <span aria-hidden className="px-0.5 text-xs text-[var(--edge-strong)]">/</span>}
        <Link to={hub.path} className={linkStyle}>{origin ? <LayoutGrid size={15} /> : <ArrowLeft size={15} />}{hub.label}</Link>
      </nav>
      {params.size === clean.size ? <ToolContent entry={entry} /> : (
        <EmptyState kind="failed" title="交易或账户编号无效" action={
          <Link to={{ pathname, search: clean.toString() }} replace state={state}
            className={buttonVariants({ variant: "secondary" })}>重新选择</Link>
        } />
      )}
    </>
  )
}
