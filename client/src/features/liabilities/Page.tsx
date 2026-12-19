import { useState } from "react"
import { useData, useItems, today, save, remove, options, type Row } from "@/core"
import {
  BentoGrid,
  BentoCard,
  PageTopBar,
  SegmentedSwitch,
  MoneyText,
  Editor,
  ResponsiveSheet,
  type Field,
} from "@/components/bento"
export function Liabilities() {
  const [tab, set] = useState("plans"),
    [edit, show] = useState<Row>(),
    [pay, paying] = useState(false)
  const plans = tab === "plans",
    path = "liabilities/" + tab,
    rows = useItems(path),
    d = useData("liabilities/overview"),
    accounts = options(useItems("accounts"))
  const close = () => {
    show(undefined)
    paying(false)
  }
  const fields: Field[] = pay
    ? [
        [
          "amount_cents",
          "还款金额",
          "money",
          Math.min(edit?.remaining_cents, edit?.installment_cents || edit?.remaining_cents),
        ],
        [plans ? "from_account_id" : "account_id", "收付账户", accounts],
        ["occurred_on", "业务日期", "date", today()],
        ["remark", "备注", "text", "", true],
      ]
    : plans
      ? [
          ["name", "计划名称"],
          ["account_id", "关联账户", accounts],
          ["total_cents", "总额", "money"],
          ["installment_cents", "每期金额", "money"],
          ["total_periods", "总期数", "number"],
          ["due_day", "每月还款日", "number"],
          ["next_due_date", "下次还款", "date"],
          ["note", "备注", "text", "", true],
        ]
      : [
          ["counterparty", "对方姓名"],
          ["direction", "方向", { lent: "借出", borrowed: "借入" }],
          ["principal_cents", "本金", "money"],
          ["due_date", "到期日", "date", "", true],
          ["note", "备注", "text", "", true],
        ]
  return (
    <>
      <PageTopBar title="负债与借贷">
        <button className="primary" onClick={() => show({})}>
          新增{plans ? "分期" : "借贷"}
        </button>
      </PageTopBar>
      <SegmentedSwitch items={{ plans: "信用与分期", lendings: "借入与借出" }} value={tab} onChange={set} />
      <BentoGrid>
        <BentoCard title={plans ? "剩余负债" : "应收"}>
          <MoneyText big value={plans ? d.total_remaining_debt_cents : d.receivable_cents} />
          <p>
            {plans ? "本月待还" : "应付"} <MoneyText value={plans ? d.monthly_due_cents : d.payable_cents} />
          </p>
        </BentoCard>
        {rows.map((r) => (
          <BentoCard
            key={r.id}
            span={6}
            title={plans ? r.name : (r.direction === "lent" ? "借出 · " : "借入 · ") + r.counterparty}
            action={<button onClick={() => show(r)}>编辑</button>}
          >
            <MoneyText value={r.remaining_cents} big />
            <p>
              {plans ? r.paid_periods + "/" + r.total_periods + " 期 · " + r.next_due_date : r.due_date} {r.note}
            </p>
            {r.remaining_cents > 0 ? (
              <button
                className="primary"
                onClick={() => {
                  show(r)
                  paying(true)
                }}
              >
                {r.direction === "lent" ? "收款" : "还款"}
              </button>
            ) : (
              <small>已结清</small>
            )}
          </BentoCard>
        ))}
      </BentoGrid>
      {edit && (
        <ResponsiveSheet title={pay ? "登记还款" : plans ? "分期计划" : "借贷记录"} close={close}>
          <Editor
            fields={fields}
            initial={pay ? undefined : edit}
            submit={(v) => {
              const target = path + (edit.id ? "/" + edit.id : "") + (pay ? (plans ? "/pay" : "/repay") : "")
              return save(target, v, !pay && edit.id ? "PUT" : "POST", close)
            }}
          />
          {edit.id && !pay && <button onClick={() => remove(path + "/" + edit.id, close)}>删除</button>}
        </ResponsiveSheet>
      )}
    </>
  )
}
