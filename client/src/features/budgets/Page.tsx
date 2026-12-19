import { useState } from "react"
import { month, useData, useItems, options, save, remove, type Row } from "@/core"
import {
  PageTopBar,
  BentoGrid,
  BentoCard,
  BentoBudgetTrack,
  Editor,
  ResponsiveSheet,
  MoneyText,
  type Field,
} from "@/components/bento"
export function Budgets() {
  const [date, set] = useState(month()),
    [edit, open] = useState<Row>()
  const d = useData("budgets?month=" + date),
    cats = options(useItems("categories?type=expense")),
    close = () => open(undefined)
  const fields: Field[] = [["limit_cents", "预算金额", "money"]]
  if (edit?.category_id === 0) fields.unshift(["category_id", "分类", cats])
  return (
    <>
      <PageTopBar title="预算">
        <input type="month" value={date} onChange={(e) => set(e.target.value || month())} />
        <button onClick={() => open({ category_id: 0 })}>添加分类预算</button>
      </PageTopBar>
      <BentoGrid>
        {d.monthly &&
          [d.monthly, ...(d.categories || [])].map((b: Row, i) => (
            <BentoCard
              key={i}
              title={b.category_name || "本月剩余预算"}
              span={i ? 6 : 12}
              action={<button onClick={() => open(b)}>编辑</button>}
            >
              <BentoBudgetTrack data={b} today={d.monthly.month_progress_percent} />
              {!i && (
                <p>
                  每日可用 <MoneyText value={b.daily_available_cents} />
                </p>
              )}
            </BentoCard>
          ))}
      </BentoGrid>
      {edit && (
        <ResponsiveSheet title={edit.category_name || "设置预算"} close={close}>
          <Editor
            initial={edit}
            fields={fields}
            submit={(v) =>
              save(
                "budgets/" + (edit.category_id != null ? "categories" : "monthly"),
                { month: date, category_id: edit.category_id, ...v },
                "PUT",
                close,
              )
            }
          />
          {!!edit.id && <button onClick={() => remove("budgets/" + edit.id, close)}>删除预算</button>}
        </ResponsiveSheet>
      )}
    </>
  )
}
