import { useEffect, useState } from "react"
import { Check, Sparkles } from "lucide-react"
import { EntityIcon } from "@/components/bento"
import { Button, Input, ResponsiveModal } from "@/components/ui"
import { decimal } from "@/core"
import { applyBudgetPlan, requestBudgetPlan, type BudgetPlanResponse, type BudgetStrategy } from "./api"

const STRATEGIES: Array<{ id: BudgetStrategy; label: string }> = [
  { id: "strict", label: "省钱" },
  { id: "balanced", label: "平衡" },
  { id: "relaxed", label: "宽松" },
]

interface DraftRow {
  category_id: number
  category_name: string
  category_icon: string
  avg_spent_cents: number
  reason: string
  checked: boolean
  amountText: string
}

const parseYuanToCents = (raw: string) => {
  const n = Number(raw.trim())
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0
}

export function BudgetAiPlanModal({ month, onClose }: { month: string; onClose: () => void }) {
  const [strategy, setStrategy] = useState<BudgetStrategy>("balanced")
  const [plan, setPlan] = useState<BudgetPlanResponse | null>(null)
  const [monthlyText, setMonthlyText] = useState("")
  const [rows, setRows] = useState<DraftRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setPlan(null)
    setRows([])
    setError("")
    requestBudgetPlan(month, strategy)
      .then((res) => {
        if (!active) return
        setPlan(res)
        setMonthlyText(String(Math.round(res.monthly_limit_cents / 100)))
        setRows(
          res.categories.map((c) => ({
            ...c,
            checked: true,
            amountText: String(Math.round(c.limit_cents / 100)),
          })),
        )
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "生成预算方案失败")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [month, strategy, attempt])

  async function onApply() {
    const monthlyCents = parseYuanToCents(monthlyText)
    const picked = rows
      .filter((r) => r.checked)
      .map((r) => ({ category_id: r.category_id, limit_cents: parseYuanToCents(r.amountText) }))
      .filter((r) => r.limit_cents > 0)
    if (monthlyCents <= 0 && picked.length === 0) {
      setError("请至少保留一项有效的预算金额")
      return
    }
    setSaving(true)
    setError("")
    const ok = await applyBudgetPlan(month, monthlyCents, picked, onClose)
    if (!ok) setSaving(false)
  }

  return (
    <ResponsiveModal
      title="AI 预算规划"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="soft" disabled={saving} onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} disabled={loading || saving || !plan} onClick={onApply}>一键应用</Button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-[var(--edge)] bg-[var(--slot)] p-0.5">
            {STRATEGIES.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={loading || saving}
                onClick={() => setStrategy(item.id)}
                className={
                  "rounded-[9px] px-3 py-1 text-[12.5px] font-medium transition-colors " +
                  (strategy === item.id
                    ? "bg-[var(--card)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--muted)] hover:text-[var(--ink)]")
                }
              >
                {item.label}
              </button>
            ))}
          </div>
          {plan && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--slot)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--muted)]">
              <Sparkles size={11} className="text-[var(--accent)]" />
              {plan.source === "ai" ? "AI 规划" : "本地测算"}
            </span>
          )}
        </div>

        {loading ? (
          <div className="space-y-2.5 py-4">
            <div className="h-12 animate-pulse rounded-xl bg-[var(--slot)]" />
            <div className="h-10 animate-pulse rounded-xl bg-[var(--slot)]" />
            <div className="h-10 animate-pulse rounded-xl bg-[var(--slot)]" />
          </div>
        ) : !plan ? (
          <div role="alert" className="flex flex-col items-center gap-3 rounded-xl bg-[var(--danger-soft)] px-4 py-5 text-center">
            <p className="m-0 text-[12.5px] font-medium text-[var(--danger)]">{error || "生成预算方案失败"}</p>
            <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>重试</Button>
          </div>
        ) : (
          <>
            <p className="m-0 rounded-xl bg-[var(--slot)]/60 px-3 py-2 text-[12.5px] leading-relaxed text-[var(--ink)]">
              {plan.summary}
              {plan.message && <span className="ml-1.5 text-[var(--muted)]">· {plan.message}</span>}
            </p>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2.5">
              <div className="text-[13px] font-semibold text-[var(--ink)]">{month} 月总预算</div>
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] text-[var(--muted)]">¥</span>
                <Input
                  type="number" min={0} step="10" aria-label="月总预算"
                  value={monthlyText} onChange={(e) => setMonthlyText(e.target.value)}
                  className="h-8 w-28 text-right font-semibold tabular-nums"
                />
              </div>
            </div>

            {rows.length > 0 && (
              <div className="max-h-[260px] space-y-1.5 overflow-y-auto pr-0.5">
                {rows.map((row, idx) => (
                  <div
                    key={row.category_id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--edge)]/70 bg-[var(--card)] px-2.5 py-2"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={row.checked}
                      aria-label={`选择${row.category_name}`}
                      onClick={() => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, checked: !r.checked } : r)))}
                      className={
                        "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors " +
                        (row.checked
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on)]"
                          : "border-[var(--edge)] bg-[var(--slot)] text-transparent")
                      }
                    >
                      <Check size={12} strokeWidth={2.5} />
                    </button>
                    <EntityIcon name={row.category_icon} hint={row.category_name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--ink)]">
                        <span className="truncate">{row.category_name}</span>
                        <span className="shrink-0 text-[11px] text-[var(--muted)] tabular-nums">
                          均 ¥{decimal(row.avg_spent_cents)}
                        </span>
                      </div>
                      {row.reason && <div className="truncate text-[11px] text-[var(--muted)]">{row.reason}</div>}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-[12px] text-[var(--muted)]">¥</span>
                      <Input
                        type="number" min={0} step="10" disabled={!row.checked}
                        aria-label={`${row.category_name}预算`}
                        value={row.amountText}
                        onChange={(e) => setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, amountText: e.target.value } : r)))}
                        className="h-8 w-24 text-right text-[13px] tabular-nums"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {plan && error && (
          <p role="alert" className="m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
            {error}
          </p>
        )}
      </div>
    </ResponsiveModal>
  )
}
