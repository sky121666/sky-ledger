import { Trash2 } from "lucide-react"
import { Button, DatePicker, Field, Input, Select, Switch } from "@/components/ui"
import type { Category, InventoryItem } from "@/types/api"
import type { Line } from "./draft"

interface Props {
  index: number
  value: Line
  categories: Category[]
  inventory: InventoryItem[]
  change: (patch: Partial<Line>) => void
  remove?: () => void
}

export function LineEditor({ index, value: l, categories, inventory, change, remove }: Props) {
  const n = index + 1
  const inventoryOptions = () => [
    { value: "0", label: "新建同名物品" },
    ...inventory.map((i) => ({ value: String(i.id), label: i.name + (i.unit ? " · " + i.unit : "") })),
  ]
  function pick(id: number) {
    const match = inventory.find((i) => i.id === id)
    change({ item: id, unit: match?.unit ?? l.unit })
  }
  return (
    <section aria-label={`第 ${n} 行商品`} className="grid min-w-0 gap-3 py-4 first:pt-0">
      <div className="flex items-center gap-2">
        <span className="shrink-0 whitespace-nowrap text-sm font-medium tabular-nums text-[var(--muted)]">{String(n).padStart(2, "0")}</span>
        <Input className="min-w-0 flex-1" aria-label={`商品名 ${n}`} value={l.name} maxLength={100} placeholder="商品名称"
          onChange={(e) => change({ name: e.target.value })} />
        <span className="shrink-0 text-[13px]">入库</span>
        <Switch aria-label={`商品 ${n} 入库`} checked={l.stock}
          onCheckedChange={(stock) => change(stock ? { stock } : { stock, item: 0, expires: "" })} />
        <Button className="shrink-0" size="icon-sm" variant="icon" aria-label={`删除商品 ${n}`} disabled={!remove} onClick={remove}>
          <Trash2 size={15} />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[1fr_0.85fr_1.25fr_1.45fr]">
        <Field label="数量">
          <Input aria-label={`数量 ${n}`} inputMode="decimal" value={l.quantity} onChange={(e) => change({ quantity: e.target.value })} />
        </Field>
        <Field label="单位">
          <Input aria-label={`单位 ${n}`} value={l.unit} maxLength={16} readOnly={!!l.item} onChange={(e) => change({ unit: e.target.value })} />
        </Field>
        <Field label="行金额（元）">
          <Input aria-label={`行金额 ${n}`} inputMode="decimal" value={l.amount} placeholder="0.00" onChange={(e) => change({ amount: e.target.value })} />
        </Field>
        <Field label="支出分类">
          <Select ariaLabel={`支出分类 ${n}`} value={l.category ? String(l.category) : ""}
            onValueChange={(s) => change({ category: Number(s) })}
            options={categories.map((c) => ({ value: String(c.id), label: c.name }))} />
        </Field>
      </div>
      {l.stock && (
        <div className="grid gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 sm:grid-cols-2">
          <Field label="入库物品">
            <Select ariaLabel={`入库物品 ${n}`} value={String(l.item)} options={inventoryOptions()} onValueChange={(s) => pick(Number(s))} />
          </Field>
          <Field label="到期日（可选）">
            <DatePicker ariaLabel={`到期日 ${n}`} value={l.expires} onChange={(expires) => change({ expires })} allowClear />
          </Field>
        </div>
      )}
    </section>
  )
}
