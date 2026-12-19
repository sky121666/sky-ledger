import { useState } from "react"
import { Minus, Plus, Clock } from "lucide-react"
import { useItems, save, remove, run, type Row } from "@/core"
import { api } from "@/platform/bridge"
import {
  BentoGrid,
  BentoCard,
  PageTopBar,
  SegmentedSwitch,
  CleanListRow,
  Editor,
  ResponsiveSheet,
  type Field,
} from "@/components/bento"
const base = "inventory/items",
  batches = "inventory/batches/"
const itemFields: Field[] = [
  ["name", "物品名称"],
  ["category", "分类", "text", "", true],
  ["barcode", "条码", "text", "", true],
  ["unit", "单位", "text", "件"],
  ["is_medicine", "放入药箱", "checkbox"],
  ["needs_restock", "加入待买", "checkbox"],
  ["note", "备注", "text", "", true],
]
const batchFields: Field[] = [
  ["quantity", "数量", "number", 1],
  ["opened_on", "开封日期", "date", "", true],
  ["expires_on", "到期日期", "date", "", true],
  ["location", "位置", "text", "", true],
]
function mark(r: Row) {
  return api(base + "/" + r.id, "PUT", {
    ...Object.fromEntries(itemFields.map(([k]) => [k, r[k]])),
    needs_restock: true,
  })
}
async function step(r: Row, b: Row, delta: number) {
  await api(batches + b.id, "PATCH", { quantity: b.quantity + delta })
  if (r.total_quantity + delta === 0 && !r.needs_restock && confirm("库存已归零，加入待买清单？")) await mark(r)
}
export function Inventory() {
  const [tab, set] = useState("all"),
    [q, search] = useState(""),
    [mode, show] = useState(""),
    [edit, select] = useState<Row>({})
  const rows = useItems("inventory?tab=" + tab + "&q=" + encodeURIComponent(q))
  function open(mode: string, row: Row = {}) {
    show(mode)
    select(row)
  }
  const close = () => show("")
  return (
    <>
      <PageTopBar title="物品">
        <input placeholder="名称或条码" value={q} onChange={(e) => search(e.target.value)} />
        <button className="primary" onClick={() => open("新增物品")}>
          新增物品
        </button>
      </PageTopBar>
      <SegmentedSwitch
        items={{ all: "全部", medicine: "药箱", expiring: "7天临期", restock: "待买清单" }}
        value={tab}
        onChange={set}
      />
      {!rows.length && <p>暂无物品</p>}
      <BentoGrid>
        {rows.map((r) => (
          <BentoCard
            key={r.id}
            span={6}
            title={r.name + " · " + r.total_quantity + r.unit}
            action={<button onClick={() => open("编辑物品", r)}>编辑</button>}
          >
            <small>
              {r.is_medicine ? "药箱" : r.category} {r.barcode} {r.needs_restock && "待买"}
            </small>
            {r.batches?.map((b: Row) => (
              <CleanListRow
                key={b.id}
                title={
                  <button onClick={() => open("编辑批次", b)}>
                    {b.expires_on || "无到期日"}{" "}
                    {b.status === "expired" ? "已过期" : b.status === "expiring_soon" ? "临期" : ""}
                  </button>
                }
                sub={b.location}
              >
                <button disabled={!b.quantity} aria-label="减少" onClick={() => run(() => step(r, b, -1))}>
                  <Minus />
                </button>
                {b.quantity}
                <button aria-label="增加" onClick={() => run(() => step(r, b, 1))}>
                  <Plus />
                </button>
              </CleanListRow>
            ))}
            <div className="tools mt-4">
              <button className="primary" onClick={() => open("补货", r)}>
                补货
              </button>
              <button onClick={() => save(base + "/" + r.id + "/snooze", { hours: 24 })}>
                <Clock />
                24h 后提醒
              </button>
              {!r.needs_restock && <button onClick={() => run(() => mark(r))}>待买</button>}
            </div>
          </BentoCard>
        ))}
      </BentoGrid>
      {mode && (
        <ResponsiveSheet title={mode} close={close}>
          <Editor
            initial={mode === "补货" ? undefined : edit}
            fields={
              mode === "新增物品" ? [...itemFields, ...batchFields] : mode === "编辑物品" ? itemFields : batchFields
            }
            submit={(v) => {
              if (v.quantity < 0) throw Error("库存不可为负数")
              if (mode === "新增物品") {
                const { quantity, opened_on, expires_on, location, ...item } = v
                return save(
                  base,
                  { ...item, initial_batch: quantity ? { quantity, opened_on, expires_on, location } : undefined },
                  "POST",
                  close,
                )
              }
              if (mode === "编辑批次") return save(batches + edit.id, v, "PATCH", close)
              if (mode === "补货") return save(base + "/" + edit.id + "/restock", v, "POST", close)
              return save(base + "/" + edit.id, v, "PUT", close)
            }}
          />
          {mode.startsWith("编辑") && (
            <button onClick={() => remove((mode === "编辑批次" ? batches : base + "/") + edit.id, close)}>删除</button>
          )}
        </ResponsiveSheet>
      )}
    </>
  )
}
