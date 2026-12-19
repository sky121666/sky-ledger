import { useState, type FormEvent } from "react"
import { Pencil, Plus } from "lucide-react"
import { save, useApiList } from "@/core"
import type { Category, Tag } from "@/types/api"
import { BentoCard, CleanRow, EntityIcon, IconPicker } from "@/components/bento"
import { Button, Field, Input, ResponsiveModal, SegmentedControl } from "@/components/ui"
import { useDeleteEntry } from "./api"

const tabs = { expense: "支出", income: "收入", tags: "标签" }
export function CatalogIconManager() {
  const [tab, setTab] = useState<keyof typeof tabs>("expense")
  const [editor, show] = useState<Partial<Category>>()
  const [icon, setIcon] = useState("tag")
  const tags = tab === "tags"
  const path = tags ? "tags" : "categories"
  const rows = useApiList<Category | Tag>(tags ? path : path + "?type=" + tab)
  const remove = useDeleteEntry()
  const close = () => show(undefined)
  function open(row?: Category | Tag) {
    setIcon(row && "icon" in row ? row.icon : "tag")
    show(row ?? {})
  }
  const target = path + (editor?.id ? "/" + editor.id : "")
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const name = String(data.get("name")).trim()
    const body = tags
      ? { name }
      : { name, icon, sort_order: Number(data.get("sort_order")), type: editor?.id ? undefined : tab }
    void save(target, body, editor?.id ? "PUT" : "POST", close)
  }
  return (
    <BentoCard
      span={6}
      title="分类与标签"
      action={
        <Button size="sm" onClick={() => open()}>
          <Plus size={14} />
          新增
        </Button>
      }
    >
      <SegmentedControl value={tab} items={tabs} onChange={setTab} />
      <div className="mt-2 max-h-80 overflow-y-auto">
        {rows.map((row) => (
          <CleanRow key={row.id} title={row.name} icon={<EntityIcon name={"icon" in row ? row.icon : "tag"} />}>
            <Button variant="icon" size="icon-sm" aria-label={"编辑" + row.name} onClick={() => open(row)}>
              <Pencil size={15} />
            </Button>
          </CleanRow>
        ))}
      </div>
      {editor && (
        <ResponsiveModal title={(editor.id ? "编辑" : "新增") + (tags ? "标签" : "分类")} onClose={close}>
          <form className="grid gap-3" onSubmit={submit}>
            <Field label="名称">
              <Input required name="name" defaultValue={editor.name} />
            </Field>
            {!tags && (
              <>
                <Field label="图标">
                  <IconPicker value={icon} onChange={setIcon} />
                </Field>
                <Field label="排序">
                  <Input required type="number" name="sort_order" defaultValue={editor.sort_order ?? 0} />
                </Field>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2">
              {editor.id && (
                <Button variant="danger" onClick={() => remove(target, editor.name ?? "", close)}>
                  删除
                </Button>
              )}
              <Button type="submit" variant="primary">
                保存
              </Button>
            </div>
          </form>
        </ResponsiveModal>
      )}
    </BentoCard>
  )
}
