import { useState } from "react"
import { Plus } from "lucide-react"
import { useData, today, save, remove, type Row } from "@/core"
import {
  BentoCard,
  BentoGrid,
  MoneyText,
  PageTopBar,
  CleanListRow,
  EntityIcon,
  Editor,
  ResponsiveSheet,
  Pager,
  SatinCard,
  type Field,
} from "@/components/bento"
const kinds = {
  cash: "现金",
  bank: "银行",
  wallet: "钱包",
  credit: "信用",
  loan: "贷款",
  investment: "投资",
  other: "其他",
}
function details(a: Row) {
  const { name, type, icon, credit_limit_cents, note, is_archived, sort_order } = a
  return { name, type, icon, credit_limit_cents, note, is_archived, sort_order }
}
function Logs({ id }: { id: number }) {
  const [page, set] = useState(1),
    d = useData("accounts/logs?account_id=" + id + "&page=" + page + "&page_size=20")
  return (
    <>
      <h2>余额流水</h2>
      {d.items?.map((r: Row, i: number) => (
        <div key={r.id}>
          {d.items[i - 1]?.occurred_on !== r.occurred_on && <p>{r.occurred_on}</p>}
          <CleanListRow
            title={r.remark || r.category_name || "余额变动"}
            icon={r.category_icon || "wallet"}
            sub={r.category_name}
          >
            <div className="money-col">
              <MoneyText value={r.delta_cents} />
              <small>
                余额 <MoneyText value={r.balance_after_cents} />
              </small>
            </div>
          </CleanListRow>
        </div>
      ))}
      {d.total === 0 && <p>暂无流水</p>}
      <Pager page={page} set={set} size={20} total={d.total} />
    </>
  )
}
export function Accounts() {
  const [id, set] = useState(0),
    [mode, show] = useState(""),
    [all, toggle] = useState(false)
  const d = useData("accounts?include_archived=" + all),
    a = d.items?.find((r: Row) => r.id === id) || d.items?.[0],
    net = d.net_worth
  const path = "accounts/" + a?.id,
    close = () => show(""),
    edit = mode === "编辑",
    adjust = mode === "校准"
  const fields: Field[] = adjust
    ? [
        ["target_balance_cents", "实际余额", "money"],
        ["occurred_on", "业务日期", "date", today()],
        ["remark", "备注", "text", "", true],
      ]
    : [
        ["name", "名称"],
        ["type", "类型", kinds],
        [
          "icon",
          "图标",
          { wallet: "钱包", banknote: "现金", landmark: "银行", "credit-card": "信用卡", coins: "硬币" },
        ],
        ["credit_limit_cents", "额度", "money", 0],
        ["note", "备注", "text", "", true],
      ]
  if (!adjust && !edit) fields.push(["initial_balance_cents", "初始余额", "money", 0])
  return (
    <>
      <PageTopBar title="账户">
        <button className="primary" onClick={() => show("新增账户")}>
          <Plus />
          新增账户
        </button>
      </PageTopBar>
      <BentoGrid>
        <BentoCard title="净资产">
          <MoneyText big value={net?.net_assets_cents} />
          <p>
            总资产 <MoneyText value={net?.total_assets_cents} /> · 总负债{" "}
            <MoneyText value={net?.total_liabilities_cents} />
          </p>
        </BentoCard>
        <BentoCard
          span={5}
          title="我的账户"
          action={
            <button aria-pressed={all} onClick={() => toggle(!all)}>
              含归档
            </button>
          }
        >
          {d.items?.map((r: Row) => (
            <button className="account" key={r.id} aria-pressed={a.id === r.id} onClick={() => set(r.id)}>
              <EntityIcon name={r.icon} />
              {r.name}
              {r.is_archived && "（归档）"}
              <MoneyText value={r.balance_cents} />
            </button>
          ))}
        </BentoCard>
        <BentoCard span={7} title={a?.name || "请先添加账户"}>
          {a && (
            <>
              <SatinCard>
                <div className="satin-top">
                  <EntityIcon name={a.icon} />
                  <span>{kinds[a.type as keyof typeof kinds] || a.type}</span>
                </div>
                <MoneyText big value={a.balance_cents} />
              </SatinCard>
              <div className="tools my-5">
                <button onClick={() => show("校准")}>校准</button>
                <button onClick={() => show("编辑")}>编辑</button>
                <button onClick={() => save(path, { ...details(a), is_archived: !a.is_archived }, "PUT")}>
                  {a.is_archived ? "取消归档" : "归档"}
                </button>
                <button onClick={() => remove(path)}>删除</button>
              </div>
              <Logs key={a.id} id={a.id} />
            </>
          )}
        </BentoCard>
      </BentoGrid>
      {mode && (
        <ResponsiveSheet title={mode} close={close}>
          <Editor
            initial={edit ? a : undefined}
            fields={fields}
            submit={(v) =>
              save(
                adjust ? path + "/adjust" : edit ? path : "accounts",
                edit ? { ...details(a), ...v } : v,
                edit ? "PUT" : "POST",
                close,
              )
            }
          />
        </ResponsiveSheet>
      )}
    </>
  )
}
