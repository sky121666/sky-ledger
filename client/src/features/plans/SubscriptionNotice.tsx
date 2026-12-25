import { BellRing, ChevronRight } from "lucide-react"
import { Link } from "react-router-dom"
import { useSubscriptions } from "./api"

export function SubscriptionNotice() {
  const { data } = useSubscriptions()
  const due = data?.items.filter((s) => s.remind)
  if (!due?.length) return null
  const first = due[0]
  return (
    <Link to="/tools/recurring?tab=subscriptions"
      className="mb-4 flex min-w-0 items-center gap-2 rounded-xl bg-[var(--accent-soft)] p-3 text-sm text-[var(--accent-ink)]">
      <BellRing size={17} className="shrink-0" />
      <span className="shrink-0">{due.length} 项续费提醒</span>
      <span className="min-w-0 flex-1 truncate">{first.name}</span>
      <span className="shrink-0">{first.next_on === data?.today ? "今天" : first.next_on}</span>
      <ChevronRight className="shrink-0" size={16} />
    </Link>
  )
}
