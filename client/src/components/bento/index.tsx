import { useRef, type ReactNode } from "react"
import * as Dialog from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { EntityIcon } from "./EntityIcon"
import { BentoLogo, SatinCard, SlidingPill, useSlidingPill } from "./Motion"
export * from "./EntityIcon"
export { BentoLogo, SatinCard, SlidingPill, useSlidingPill }
import { decimal, useApp, type Row, types } from "@/core"
export * from "./Chart"
export * from "./Form"
type Content = { children?: ReactNode }
export function BrandMark() {
  const { prefs: p } = useApp()
  return (
    <strong className="brand">
      {p.brand_mode !== "text" && <BentoLogo />}
      {p.brand_mode !== "icon" && <span>{p.brand_title}</span>}
    </strong>
  )
}
export function BentoGrid({ children }: Content) {
  return <div className="bento">{children}</div>
}
export function BentoCard({
  children,
  title,
  span = 12,
  action,
}: Content & { title?: ReactNode; span?: number; action?: ReactNode }) {
  return (
    <section className="card rounded-[20px] p-5" style={{ gridColumn: "span " + span }}>
      {(title || action) && (
        <header>
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}
export function PageTopBar({ title, children }: Content & { title: string }) {
  return (
    <header className="page">
      <h1>{title}</h1>
      <div className="tools">{children}</div>
    </header>
  )
}
export function MoneyText({ value, big = false }: { value?: number; big?: boolean }) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <strong className={"money tabular-nums " + (big ? "big" : "")}>
      {hidden ? (
        "****"
      ) : !Number.isSafeInteger(value) ? (
        "—"
      ) : (
        <>
          {value! < 0 ? "−" : ""}
          <span>¥</span>
          {decimal(Math.abs(value!)).replace(/\B(?=(\d{3})+\.)/g, ",")}
        </>
      )}
    </strong>
  )
}
export function SegmentedSwitch({
  value,
  onChange,
  items,
}: {
  value: string
  onChange: (v: string) => void
  items: Record<string, string>
}) {
  const ref = useRef<HTMLDivElement>(null)
  const rect = useSlidingPill(ref, value, '[aria-pressed="true"]')
  return (
    <div ref={ref} className="segments">
      <SlidingPill rect={rect} className="sliding-pill is-card" />
      {Object.entries(items).map(([id, label]) => (
        <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function BentoBudgetTrack({ data: d, today }: { data: Row; today?: number }) {
  if (d.status === "unset") return <p>未设预算</p>
  return (
    <>
      <header>
        <MoneyText value={d.remaining_cents} big />
        <b className="pct-badge tabular-nums">{d.usage_percent}%</b>
      </header>
      <div className="track">
        <i style={{ width: Math.min(100, d.usage_percent) + "%" }} />
      </div>
      {today != null && (
        <small className="marker tabular-nums" style={{ left: "clamp(0px, calc(" + today + "% - 32px), 100% - 70px)" }}>
          今日 {today}%
        </small>
      )}
      <header className="budget-meta">
        <MoneyText value={d.spent_cents} />
        <MoneyText value={d.limit_cents ?? d.monthly_limit_cents} />
      </header>
    </>
  )
}
export function CleanListRow({
  children,
  title,
  sub,
  icon,
}: Content & { title: ReactNode; sub?: ReactNode; icon?: string }) {
  return (
    <div className="row">
      {icon != null && <EntityIcon name={icon} />}
      <div className="grow min-w-0">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </div>
      {children}
    </div>
  )
}
export function TransactionRow({ data: t, children }: Content & { data: Row }) {
  return (
    <CleanListRow
      title={t.remark || t.category_name || types[t.type as keyof typeof types]}
      icon={t.category_icon || t.type}
      sub={[t.occurred_on, t.category_name, t.account_name, t.to_account_name, t.tags?.join(" · ")]
        .filter(Boolean)
        .join(" · ")}
    >
      <MoneyText value={t.type === "expense" ? -t.amount_cents : t.amount_cents} />
      {children}
    </CleanListRow>
  )
}
export function Ranking({ rows = [] }: { rows?: Row[] }) {
  return rows.length ? (
    rows.map((r, i) => (
      <CleanListRow
        key={r.category_id}
        title={r.name}
        icon={r.icon}
        sub={
          <div className="track">
            <i style={{ width: r.percent + "%", opacity: Math.max(0.3, 1 - i * 0.13) }} />
          </div>
        }
      >
        <small className="rank-pct tabular-nums">{Number(r.percent).toFixed(1)}%</small>
        <span className="rank-money">
          <MoneyText value={r.amount_cents} />
        </span>
      </CleanListRow>
    ))
  ) : (
    <p>暂无分类数据</p>
  )
}
export function ResponsiveSheet({ title, close, children }: Content & { title: string; close: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content aria-describedby={undefined} className="sheet">
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close aria-label="关闭">
              <X />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Pager({
  page,
  total,
  size,
  set,
}: {
  page: number
  total: number
  size: number
  set: (p: number) => void
}) {
  return total > size ? (
    <header>
      <button disabled={page === 1} onClick={() => set(page - 1)}>
        上一页
      </button>
      {page} / {Math.ceil(total / size)}
      <button disabled={page * size >= total} onClick={() => set(page + 1)}>
        下一页
      </button>
    </header>
  ) : null
}
