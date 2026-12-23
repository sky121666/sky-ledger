import { useId, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Button, Field, Input, ResponsiveModal, SegmentedControl, Select, Switch } from "@/components/ui"
import type { Category } from "@/types/api"
import { fieldLabels, modeLabels, type Rule, type RuleInput } from "./api"

type Props = {
  rule?: Rule
  categories: Category[]
  busy: boolean
  error: string
  onSave: (input: RuleInput) => void
  close: () => void
}

export function RuleEditor({ rule, categories, busy, error, onSave, close }: Props) {
  const formId = useId()
  const [type, setType] = useState<RuleInput["type"]>(rule?.type ?? "expense")
  const [field, setField] = useState<RuleInput["field"]>(rule?.field ?? "merchant")
  const [mode, setMode] = useState<RuleInput["mode"]>(rule?.mode ?? "contains")
  const [pattern, setPattern] = useState(rule?.pattern ?? "")
  const [category, setCategory] = useState(rule?.category_id)
  const [priority, setPriority] = useState(String(rule?.priority ?? 100))
  const [enabled, setEnabled] = useState(rule?.enabled ?? true)
  const [advanced, setAdvanced] = useState(field !== "merchant" || priority !== "100" || !enabled)
  const choices = categories.filter((cat) => cat.type === type)
  const selected = choices.find((cat) => cat.id === category) ?? (category ? undefined : choices[0])
  const priorityOK = /^\d+$/.test(priority) && Number(priority) >= 1 && Number(priority) <= 9999
  const expanded = advanced || !priorityOK
  const valid = selected && !!pattern.trim() && priorityOK && Array.from(pattern.trim()).length <= 120

  return (
    <ResponsiveModal title={rule ? "编辑规则" : "新建规则"} onClose={() => { if (!busy) close() }}
      className="w-[min(94vw,460px)]" footer={
        <div className="grid gap-2">
          {error && <p role="alert" className="max-h-16 overflow-y-auto text-sm text-[var(--danger)]">{error}</p>}
          <Button type="submit" form={formId} variant="primary" size="lg" loading={busy} disabled={!valid}>保存规则</Button>
        </div>
      }>
      <form id={formId} className="grid min-w-0 gap-4" onSubmit={(e) => {
        e.preventDefault()
        if (!busy && valid && selected) {
          onSave({ type, field, mode, pattern, category_id: selected.id, priority: Number(priority), enabled })
        }
      }}>
        <SegmentedControl value={type} onChange={(v) => { setType(v); if (v !== type) setCategory(undefined) }}
          items={{ expense: "支出", income: "收入" }} />
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={formId + "-keyword"} className="text-sm font-medium">关键词</label>
            <SegmentedControl value={mode} onChange={setMode} items={{ contains: modeLabels.contains, exact: modeLabels.exact }} />
          </div>
          <Input id={formId + "-keyword"} aria-label="关键词" value={pattern} onChange={(e) => setPattern(e.target.value)}
            placeholder={field === "merchant" ? "例如 星辰咖啡" : "例如 月度通勤卡"} />
          {Array.from(pattern.trim()).length > 120 && <span role="alert" className="text-xs text-[var(--danger)]">最多 120 个字</span>}
        </div>
        <Field label="目标分类" error={!choices.length ? "暂无可用分类" : undefined}>
          <Select value={selected ? String(selected.id) : ""} onValueChange={(v) => setCategory(Number(v))}
            ariaLabel="目标分类" options={choices.map((cat) => ({ value: String(cat.id), label: cat.name }))} />
        </Field>
        <div>
          <button type="button" className="flex w-full items-center justify-between py-2 text-sm font-medium"
            aria-expanded={expanded} onClick={() => setAdvanced(!expanded)}>
            高级匹配条件<ChevronDown aria-hidden size={16} className={expanded ? "rotate-180" : ""} />
          </button>
          <div className="collapse-grid" data-open={expanded} inert={!expanded}>
            <div className="collapse-grid-inner">
              <div className="mt-2 grid gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  匹配字段<SegmentedControl value={field} onChange={setField} items={fieldLabels} />
                </div>
                <Field label="优先级" error={priorityOK ? undefined : "请输入 1 至 9999 的整数"}>
                  <Input aria-label="优先级" aria-invalid={!priorityOK} value={priority} inputMode="numeric"
                    onChange={(e) => { setAdvanced(true); setPriority(e.target.value) }} />
                </Field>
                <p className="text-xs text-[var(--muted)]">数字越大越优先，同级按创建顺序。手选分类优先。</p>
                <label className="flex items-center justify-between gap-2 text-sm">启用<Switch checked={enabled} onCheckedChange={setEnabled} aria-label="启用" /></label>
              </div>
            </div>
          </div>
        </div>
      </form>
    </ResponsiveModal>
  )
}
