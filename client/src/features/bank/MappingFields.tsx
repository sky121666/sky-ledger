import { Field, Select } from "@/components/ui"
import { columnLabels, type Column, type Inspection, type Mapping } from "./api"

type Props = {
  sheet: Inspection
  columns: Mapping
  onChange: (columns: Mapping) => void
  positive: boolean
  setPositive: (positive: boolean) => void
}

export function MappingFields({ sheet, columns, onChange, positive, setPositive }: Props) {
  function assign(key: Column, index: number) {
    const next = { ...columns }
    if (index && (key === "income" || key === "expense")) {
      delete next.amount
      delete next.direction
    }
    if (index && (key === "amount" || key === "direction")) {
      delete next.income
      delete next.expense
    }
    if (index) next[key] = index
    else delete next[key]
    onChange(next)
  }
  const options = [{ value: "0", label: "不使用" }, ...sheet.headers.map((name, i) => ({
    value: String(i + 1), label: `${i + 1} · ${name || "空白列"}`,
  }))]
  return <div className="grid min-w-0 gap-3 border-t border-[var(--edge)] pt-4">
    <strong>核对列映射</strong>
    <p className="text-xs leading-relaxed text-[var(--muted)]">
      金额单位为元。使用单列金额时可指定方向列，选择收入或支出列会切换为拆列模式。建议保留流水号，便于跨文件识别重复。
    </p>
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
      {(Object.keys(columnLabels) as Column[]).map((key) => (
        <Field key={key} label={columnLabels[key]}>
          <Select ariaLabel={columnLabels[key]} options={options} value={String(columns[key] || 0)} onValueChange={(v) => assign(key, Number(v))} />
        </Field>
      ))}
      {!!columns.amount && !columns.direction && <Field label="正数表示">
        <Select ariaLabel="正数表示" value={positive ? "expense" : "income"} onValueChange={(v) => setPositive(v === "expense")}
          options={[{ value: "income", label: "收入" }, { value: "expense", label: "支出（如信用卡消费）" }]} />
      </Field>}
    </div>
  </div>
}
