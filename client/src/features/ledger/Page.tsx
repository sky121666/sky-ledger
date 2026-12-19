import { useState } from "react"
import { Pencil, Trash2 } from "lucide-react"
import { month, options, useItems, useData, run, save, remove, types, type Row } from "@/core"
import { download, api } from "@/platform/bridge"
import {
  PageTopBar,
  BentoCard,
  TransactionRow,
  ResponsiveSheet,
  CleanListRow,
  Pager,
  Fields,
  MoneyText,
} from "@/components/bento"
import { Quick } from "./Quick"
export { Quick }
function Library({ mode, close }: { mode: string; close: () => void }) {
  const list = useItems(mode),
    template = mode === "templates",
    [create, set] = useState(false)
  return (
    <ResponsiveSheet title={template ? "记账模板" : "周期记账"} close={close}>
      <button onClick={() => set(true)}>新建</button>
      {list.map((r) => (
        <CleanListRow
          key={r.id}
          title={
            template
              ? r.name
              : r.name + " · " + ({ monthly: "每月", weekly: "每周", daily: "每日" }[String(r.frequency)] || "周期")
          }
          sub={<MoneyText value={r.amount_cents} />}
        >
          <button onClick={() => save(mode + "/" + r.id + (template ? "/apply" : "/execute"), {})}>记一笔</button>
          <button aria-label="删除" onClick={() => remove(mode + "/" + r.id)}>
            <Trash2 />
          </button>
        </CleanListRow>
      ))}
      {create && <Quick mode={mode} close={() => set(false)} />}
    </ResponsiveSheet>
  )
}
export function Ledger() {
  const [params, set] = useState(new URLSearchParams({ month: month() })),
    [page, go] = useState(1),
    [ids, select] = useState<number[]>([]),
    [edit, open] = useState<Row>(),
    [mode, show] = useState("")
  const d = useData("transactions?" + params + "&page=" + page + "&page_size=30"),
    accounts = options(useItems("accounts"))
  const cats = options([...useItems("categories?type=expense"), ...useItems("categories?type=income")])
  const range = new URLSearchParams({ start: params.get("start") || "", end: params.get("end") || "" })
  return (
    <>
      <PageTopBar title="明细">
        {Object.entries({ templates: "模板", recurring: "周期记账", csv: "CSV" }).map(([k, v]) => (
          <button key={k} onClick={() => show(k)}>
            {v}
          </button>
        ))}
      </PageTopBar>
      <BentoCard>
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault()
            set(new URLSearchParams(new FormData(e.currentTarget) as any))
            go(1)
            select([])
          }}
        >
          <Fields
            fields={[
              ["month", "月份", "month", month(), true],
              ["q", "搜索", "text", "", true],
              ["type", "类型", { "": "全部", ...types }, "", true],
              ["account_id", "账户", { "": "全部", ...accounts }, "", true],
              ["category_id", "分类", { "": "全部", ...cats }, "", true],
              ["tag", "标签", "text", "", true],
              ["start", "开始", "date", "", true],
              ["end", "结束", "date", "", true],
            ]}
          />
          <button className="primary">筛选</button>
        </form>
        <header>
          <p>
            收入 <MoneyText value={d.income_cents} /> · 支出 <MoneyText value={d.expense_cents} />
          </p>
          {!!ids.length && (
            <button
              onClick={() =>
                confirm("删除选中的 " + ids.length + " 笔交易？") &&
                save("transactions/batch-delete", { ids }, "POST", () => select([]))
              }
            >
              删除所选 ({ids.length})
            </button>
          )}
        </header>
        {d.items?.map((t: Row) => (
          <TransactionRow key={t.id} data={t}>
            <button aria-label="编辑" onClick={() => open(t)}>
              <Pencil />
            </button>
            <input
              type="checkbox"
              aria-label="选择交易"
              checked={ids.includes(t.id)}
              onChange={(e) => select(e.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))}
            />
          </TransactionRow>
        ))}
        {d.total === 0 && <p>暂无符合条件的交易</p>}
        <Pager page={page} set={go} total={d.total} size={30} />
      </BentoCard>
      {edit && <Quick initial={edit} close={() => open(undefined)} />}
      {mode === "csv" ? (
        <ResponsiveSheet title="导入与导出" close={() => show("")}>
          <button onClick={() => run(() => download("transactions/export/csv?" + range, "sky-ledger.csv"))}>
            按起止日期导出 CSV
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              run(async () => {
                const d = await api("transactions/import/csv", "POST", {
                  default_account_id: Number(form.get("account_id")),
                  csv_content: await (form.get("file") as File).text(),
                })
                return "导入 " + d.imported + "，跳过 " + d.skipped + " " + (d.errors || []).join("、")
              })
            }}
          >
            <Fields
              fields={[
                ["account_id", "默认账户", accounts],
                ["file", "CSV 文件", "file"],
              ]}
            />
            <button>导入 CSV</button>
          </form>
        </ResponsiveSheet>
      ) : (
        mode && <Library mode={mode} close={() => show("")} />
      )}
    </>
  )
}
