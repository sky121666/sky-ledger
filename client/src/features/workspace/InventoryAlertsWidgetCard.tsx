import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, ChevronRight, Clock, Package, Pill, ShoppingCart } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, CardTitle, Tip } from "@/components/ui"
import { useItemImage } from "@/features/inventory"
import { WIDGET_TITLES } from "@/features/widgetLayout"
import { api } from "@/platform/bridge"
import type { InventoryItem, InventoryResponse, WidgetsBundle } from "@/types/api"
import { getWidgetHref } from "./api"

function daysUntil(iso?: string): number | null {
  if (!iso) return null
  const target = new Date(`${iso.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(target.getTime())) return null
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

function itemPriority(item: InventoryItem): number {
  if (item.urgency_status === "expired") return 0
  if (item.urgency_status === "expiring_soon") return 1
  if (item.needs_restock) return 2
  return 3
}

function itemMeta(item: InventoryItem): { label: string; tone: string; href: string } {
  if (item.urgency_status === "expired") {
    return { label: "已过期", tone: "text-[var(--danger)]", href: "/inventory?tab=expiring" }
  }
  if (item.urgency_status === "expiring_soon") {
    const d = daysUntil(item.earliest_expiry)
    return {
      label: d !== null && d <= 0 ? "今日到期" : d !== null ? `剩 ${d} 天` : "即将到期",
      tone: "text-[var(--warn)]",
      href: "/inventory?tab=expiring",
    }
  }
  return { label: "待补货", tone: "text-[var(--muted)]", href: "/inventory?tab=restock" }
}

function InventoryAlertTile({ item }: { item: InventoryItem }) {
  const src = useItemImage(item.id, item.image_url)
  const meta = itemMeta(item)
  const Icon = item.is_medicine ? Pill : Package
  const iconTone = item.urgency_status === "expired"
    ? "bg-[var(--danger-soft)] text-[var(--danger)]"
    : item.urgency_status === "expiring_soon"
      ? "bg-[var(--warn-soft)] text-[var(--warn)]"
      : "bg-[var(--slot)] text-[var(--muted)]"

  return (
    <Link
      to={meta.href}
      className="flex min-w-0 items-center gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60"
    >
      {src ? (
        <img src={src} alt={item.name} className="size-7 shrink-0 rounded-[7px] object-cover" />
      ) : (
        <span aria-hidden className={`flex size-7 shrink-0 items-center justify-center rounded-[7px] ${iconTone}`}>
          <Icon size={14} strokeWidth={1.75} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-medium text-[var(--ink)]">{item.name}</div>
        <div className={`truncate text-[11px] font-medium tabular-nums ${meta.tone}`}>{meta.label}</div>
      </div>
    </Link>
  )
}

export function InventoryAlertsWidgetCard({ span, data }: { span: number; data: WidgetsBundle }) {
  const href = getWidgetHref("inventory_alerts", data.month)
  const a = data.alerts
  const expired = a?.expired_count ?? 0
  const expiring = a?.expiring_soon_count ?? 0
  const restock = a?.restock_count ?? 0
  const total = expired + expiring + restock

  const { data: inv } = useQuery<InventoryResponse>({
    queryKey: ["inventory?tab=all"],
    queryFn: () => api("inventory?tab=all") as Promise<InventoryResponse>,
    enabled: total > 0,
    staleTime: 60_000,
    retry: false,
  })

  if (total === 0) {
    return (
      <BentoCard span={span} className="flex-row items-center gap-3 self-start py-3 max-md:py-2.5">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--slot)] text-[var(--muted)]">
          <Package size={16} strokeWidth={1.75} />
        </span>
        <CardTitle className="shrink-0 text-[13.5px]">{WIDGET_TITLES.inventory_alerts}</CardTitle>
        <Link to={href} className="flex min-w-0 flex-1 items-center justify-end gap-1.5 py-1 text-right text-xs tabular-nums text-[var(--muted)] no-underline hover:text-[var(--ink)]">
          <span>暂无提醒</span>
        </Link>
        <Tip label="查看详情">
          <Link to={href} aria-label="展开"
            className="-mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-chip)] text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]">
            <ChevronRight size={16} strokeWidth={1.75} />
          </Link>
        </Tip>
      </BentoCard>
    )
  }

  const urgentItems = (inv?.items ?? [])
    .filter((it) => it.urgency_status === "expired" || it.urgency_status === "expiring_soon" || it.needs_restock)
    .sort((x, y) => itemPriority(x) - itemPriority(y) || (x.earliest_expiry || "9999").localeCompare(y.earliest_expiry || "9999"))
    .slice(0, 3)

  const countTone = expired > 0 ? "text-[var(--danger)]" : expiring > 0 ? "text-[var(--warn)]" : "text-[var(--ink)]"
  const badges = [
    expired > 0 && { label: `过期 ${expired}`, tone: "danger" as const, to: "/inventory?tab=expiring" },
    expiring > 0 && { label: `临期 ${expiring}`, tone: "warn" as const, to: "/inventory?tab=expiring" },
    restock > 0 && { label: `待买 ${restock}`, tone: "neutral" as const, to: "/inventory?tab=restock" },
  ].filter(Boolean) as Array<{ label: string; tone: "danger" | "warn" | "neutral"; to: string }>

  return (
    <BentoCard title={WIDGET_TITLES.inventory_alerts} href={href} span={span}>
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex items-end justify-between gap-2">
          <div>
            <span className="text-xs text-[var(--muted)]">需关注</span>
            <div className={`mt-0.5 flex items-baseline gap-1 font-semibold tabular-nums leading-none tracking-tight ${countTone}`}>
              <span className="text-[30px] max-md:text-[26px]">{total}</span>
              <span className="text-sm font-medium opacity-75">件</span>
            </div>
          </div>
          <div className="mb-1 flex flex-wrap justify-end gap-1.5">
            {badges.map((b) => (
              <Link key={b.label} to={b.to} className="no-underline">
                <Badge tone={b.tone} className="px-2 py-0.5 text-[11px] font-medium">{b.label}</Badge>
              </Link>
            ))}
          </div>
        </div>
        {urgentItems.length > 0 ? (
          <div className={`grid gap-2 ${urgentItems.length === 1 ? "grid-cols-1" : urgentItems.length === 2 ? "grid-cols-2" : "grid-cols-3 max-sm:grid-cols-1"}`}>
            {urgentItems.map((it) => <InventoryAlertTile key={it.id} item={it} />)}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <Link to="/inventory?tab=expiring" className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
                <AlertTriangle size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--danger)]" />
                <span>已过期</span>
              </div>
              <div className={`mt-0.5 text-[13px] font-semibold tabular-nums ${expired > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>{expired} 件</div>
            </Link>
            <Link to="/inventory?tab=expiring" className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
                <Clock size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--warn)]" />
                <span>7天临期</span>
              </div>
              <div className={`mt-0.5 text-[13px] font-semibold tabular-nums ${expiring > 0 ? "text-[var(--warn)]" : "text-[var(--ink)]"}`}>{expiring} 件</div>
            </Link>
            <Link to="/inventory?tab=restock" className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
                <ShoppingCart size={12} strokeWidth={1.75} aria-hidden className="shrink-0 opacity-75" />
                <span>待补货</span>
              </div>
              <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[var(--ink)]">{restock} 件</div>
            </Link>
          </div>
        )}
      </div>
    </BentoCard>
  )
}
