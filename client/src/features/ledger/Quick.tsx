import { useState } from "react"
import { z } from "zod"
import { Link } from "react-router-dom"
import { api, record } from "@/platform/bridge"
import { types, today, useItems, useApp, run, remove, options, notify, type Row } from "@/core"
import { ResponsiveSheet, SegmentedSwitch, Editor, MoneyText, type Field } from "@/components/bento"
const schema = z.object({
  type: z.enum(["expense", "income", "transfer"]),
  amount_cents: z.number().int().positive(),
  occurred_on: z.iso.date(),
  remark: z.string(),
  suggested_category_id: z.number().nullable(),
  suggested_account_id: z.number().nullable(),
})
function Recognition({ apply }: { apply: (r: Row) => void }) {
  const [draft, set] = useState<Row>(),
    [busy, wait] = useState(false)
  return (
    <div className="slot">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const input = new FormData(e.currentTarget),
            file = input.get("image") as File
          wait(true)
          set(undefined)
          try {
            const body: Row = { text: input.get("text") }
            if (file.size) {
              const reader = new FileReader()
              body.image_base64 = await new Promise((resolve, reject) => {
                reader.onload = () => resolve(String(reader.result).split(",")[1])
                reader.onerror = reject
                reader.readAsDataURL(file)
              })
              body.mime_type = file.type
            }
            const result = await api("ai/quick-entry", "POST", body)
            set(schema.parse(result.draft))
          } catch {
            notify("未能识别，已保留手填内容")
          } finally {
            wait(false)
          }
        }}
      >
        <input name="text" placeholder="AI 一句话，例如昨天午饭 28 元" />
        <input name="image" aria-label="上传小票" type="file" accept="image/*" />
        <button disabled={busy}>{busy ? "识别中…" : "识别文字或小票"}</button>
      </form>
      {draft && (
        <button
          onClick={() => {
            apply(draft)
            set(undefined)
          }}
        >
          回填 {draft.remark} <MoneyText value={draft.amount_cents} />
        </button>
      )}
    </div>
  )
}
export function Quick({
  close,
  initial = {},
  mode = "transactions",
}: {
  close: () => void
  initial?: Row
  mode?: string
}) {
  const [type, set] = useState(initial.type || "expense"),
    [draft, fill] = useState<Row>(initial),
    [key] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"))
  const { user } = useApp(),
    accounts = useItems("accounts"),
    categories = useItems(type === "transfer" ? "" : "categories?type=" + type),
    tags = useItems("tags")
  const fields: Field[] = [
    ...(mode !== "transactions" ? ([["name", "名称"]] as Field[]) : []),
    ["amount_cents", "金额（元）", "money"],
    ["account_id", type === "transfer" ? "转出账户" : "账户", options(accounts)],
    type === "transfer"
      ? ["to_account_id", "转入账户", options(accounts)]
      : ["category_id", "分类", options(categories)],
    ["tags", "标签", "text", initial.tags?.join(","), true],
    ["occurred_on", "业务日期", "date", today()],
    ["remark", "备注", "text", "", true],
  ]
  if (mode === "recurring") fields.push(["frequency", "周期", { monthly: "每月", weekly: "每周", daily: "每日" }])
  return (
    <ResponsiveSheet
      title={
        initial.id ? "编辑交易" : mode === "transactions" ? "记一笔" : mode === "templates" ? "新建模板" : "周期记账"
      }
      close={close}
    >
      {!accounts.length ? (
        <Link to="/accounts" onClick={close}>
          请先添加账户
        </Link>
      ) : (
        <>
          {mode === "transactions" && (
            <Recognition
              apply={(d) => {
                set(d.type)
                fill({
                  ...d,
                  category_id: d.suggested_category_id,
                  account_id: d.suggested_account_id,
                  revision: Date.now(),
                })
              }}
            />
          )}
          <SegmentedSwitch value={type} items={types} onChange={set} />
          <Editor
            key={draft.revision}
            fields={fields}
            initial={{ ...draft, tags: initial.tags?.join(",") }}
            submit={(data) => {
              if (data.amount_cents <= 0) throw Error("金额必须大于零")
              if (data.account_id === data.to_account_id) throw Error("请选不同的转入账户")
              const body = {
                ...data,
                type,
                tags: data.tags
                  .split(/[,，]/)
                  .map((s: string) => s.trim())
                  .filter(Boolean),
              }
              return run(
                () =>
                  initial.id
                    ? api("transactions/" + initial.id, "PUT", body)
                    : mode === "transactions"
                      ? record(body, user, key)
                      : api(mode, "POST", body),
                close,
              )
            }}
          >
            {!!tags.length && <small>已有标签 · {tags.map((t) => t.name).join("、")}</small>}
          </Editor>
          {initial.id && <button onClick={() => remove("transactions/" + initial.id, close)}>删除交易</button>}
        </>
      )}
    </ResponsiveSheet>
  )
}
