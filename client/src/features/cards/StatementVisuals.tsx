import type { Statement } from "./api"

function Cycle({ bill }: { bill: Statement }) {
  const nodes = [
    ["起始", bill.statement_start], ["出账", bill.statement_on],
    ["还款", bill.due_on], ["下次出账", bill.next_statement_on],
  ]
  const current = nodes.reduce((last, [, date], i) => date <= bill.as_of ? i : last, 0)
  const start = Date.parse(nodes[current][1])
  const end = Date.parse(nodes[current + 1]?.[1] ?? "")
  const fraction = end > start ? Math.max(0, (Date.parse(bill.as_of) - start) / (end - start)) : 0
  const position = (current + fraction) / 3 * 100
  return (
    <div className="relative text-center text-xs tabular-nums text-[var(--muted)]">
      <div aria-hidden className="absolute inset-x-[12.5%] top-1 h-0.5 bg-[var(--slot-hover)]">
        <div className="h-full bg-[var(--accent)]" style={{ width: `${position}%` }} />
        <span className="absolute top-1/2 z-10 size-3 -translate-1/2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--card)]"
          style={{ left: `${position}%` }} />
      </div>
      <ol aria-label={`账单周期，截至 ${bill.as_of}`} className="relative grid grid-cols-4">
        {nodes.map(([label, date], i) => (
          <li key={label} aria-current={current === i ? "step" : undefined}
            className="grid min-w-0 justify-items-center gap-1 aria-current:font-semibold aria-current:text-[var(--accent-ink)]">
            <span aria-hidden className={`my-px size-2 rounded-full ${i <= current ? "bg-[var(--accent)]" : "bg-[var(--slot-hover)]"}`} />
            <span>{label}</span>
            <time dateTime={date} title={date}>{date.slice(5)}</time>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function StatementVisuals({ bill, hidden }: { bill: Statement; hidden: boolean }) {
  const parts = [
    { label: "本期应还", value: bill.remaining_cents, color: "bg-[var(--accent)]" },
    { label: "未出账消费", value: bill.unbilled_cents, color: "bg-[var(--accent)]/45" },
    { label: "可用", value: bill.available_cents, color: "bg-[var(--slot-hover)]" },
  ]
  const total = parts.reduce((sum, part) => sum + part.value, 0)
  const marked = !hidden && total > 0 && bill.minimum_remaining_cents > 0
  return (
    <div className="mt-5 grid gap-5">
      <Cycle bill={bill} />
      <div>
        <div aria-hidden className="relative flex h-2.5 rounded-[var(--radius-chip)] bg-[var(--slot)]">
          {!hidden && total > 0 && parts.map(({ label, value, color }) => (
            <span key={label} className={`rounded-[inherit] ${color}`} style={{ width: `${value / total * 100}%` }} />
          ))}
          {marked && <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-[var(--ink)]"
            style={{ left: `${Math.min(100, bill.minimum_remaining_cents / total * 100)}%` }} />}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
          {parts.map(({ label, color }) => (
            <span key={label} className="inline-flex items-center gap-1">
              <i aria-hidden className={`size-2 rounded-full ${color}`} />{label}
            </span>
          ))}
          {marked && <span className="inline-flex items-center gap-1"><i className="h-3 w-0.5 bg-[var(--ink)]" />最低还需</span>}
        </div>
      </div>
    </div>
  )
}
