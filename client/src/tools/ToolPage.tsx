import { useLayoutEffect, useState } from "react"
import { Link, Navigate, useLocation, useParams } from "react-router-dom"
import { ArrowLeft, LayoutGrid } from "lucide-react"
import { buttonVariants, EmptyState } from "@/components/ui"
import { hub, tools, type ToolEntry } from "./catalog"
import { ToolContent } from "./ToolContent"
import { cleanContext, readOrigin } from "./context"
import { ToolHub } from "./ToolHub"

export function ToolPage() {
  const key = useParams()["*"]
  const { pathname } = useLocation()
  const entry = tools.find((tool) => tool.key === key)
  useLayoutEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" })
  }, [pathname])
  if (!tools.length) return <Navigate to="/" replace />
  if (!key) return <ToolHub />
  if (!entry) return <Navigate to={hub.path} replace />
  return <ToolFrame key={entry.key} entry={entry} />
}

function ToolFrame({ entry }: { entry: ToolEntry }) {
  const { pathname, search, state } = useLocation()
  // 同一工具内切换交易或账户时，保留组件状态和进入工具时的返回地址。
  const [origin] = useState(() => readOrigin(state))
  const params = new URLSearchParams(search)
  const clean = cleanContext(params)
  const linkStyle = buttonVariants({ variant: "ghost", size: "sm", className: "rounded-[var(--radius-chip)] no-underline max-md:h-11" })
  return (
    <>
      <nav aria-label="功能导航" className="mb-3 -ml-2 flex flex-wrap items-center gap-1 print:hidden">
        {origin && <Link to={origin.to} replace className={linkStyle}><ArrowLeft size={15} />返回{origin.label}</Link>}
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
