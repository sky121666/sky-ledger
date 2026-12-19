import { useState } from "react"
import { Plus, Pencil } from "lucide-react"
import { useItems, run, save, remove, type Row } from "@/core"
import { BentoCard, ResponsiveSheet, Editor, SegmentedSwitch, CleanListRow, type Field } from "@/components/bento"
import { api } from "@/platform/bridge"
export function Manager({ ai = false }: { ai?: boolean }) {
  const [tab, set] = useState("expense"),
    [edit, show] = useState<Row>()
  const tags = tab === "tags",
    path = ai ? "ai/providers" : tags ? "tags" : "categories",
    rows = useItems(path + (ai || tags ? "" : "?type=" + tab))
  const fields: Field[] = [["name", "名称"]]
  if (ai)
    fields.push(
      ["base_url", "服务地址", "url"],
      ["model", "模型"],
      ["api_key", edit?.id ? "密钥（留空保留）" : "密钥", "password", "", true],
      ["is_default", "默认服务商", "checkbox"],
    )
  else if (!tags) fields.push(["icon", "Lucide 图标名", "text", "tag"], ["sort_order", "排序", "number", 0])
  const close = () => show(undefined)
  return (
    <BentoCard
      span={6}
      title={ai ? "AI 服务商" : "分类与标签"}
      action={
        <button onClick={() => show({})}>
          <Plus />
          新增
        </button>
      }
    >
      {!ai && <SegmentedSwitch items={{ expense: "支出", income: "收入", tags: "标签" }} value={tab} onChange={set} />}
      {rows.map((r) => (
        <CleanListRow key={r.id} title={r.name} icon={r.icon} sub={ai && [r.model, r.api_key_preview].join(" · ")}>
          {ai && (
            <button
              onClick={() =>
                run(async () => {
                  const result = await api(path + "/" + r.id + "/test", "POST", {})
                  return (result.ok ? "连接成功" : "探测失败") + " " + result.latency_ms + " ms " + result.message
                })
              }
            >
              探测
            </button>
          )}
          <button aria-label="编辑" onClick={() => show(r)}>
            <Pencil />
          </button>
        </CleanListRow>
      ))}
      {edit && (
        <ResponsiveSheet title={edit.id ? "编辑" : "新增"} close={close}>
          <Editor
            fields={fields}
            initial={edit}
            submit={(v) =>
              save(
                path + (edit.id ? "/" + edit.id : ""),
                !edit.id && !ai && !tags ? { ...v, type: tab } : v,
                edit.id ? "PUT" : "POST",
                close,
              )
            }
          />
          {edit.id && <button onClick={() => remove(path + "/" + edit.id, close)}>删除</button>}
        </ResponsiveSheet>
      )}
    </BentoCard>
  )
}
