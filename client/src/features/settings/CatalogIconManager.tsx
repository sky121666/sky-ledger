import { useState, type FormEvent } from "react"
import { Pencil, Plus } from "lucide-react"
import { save, useApiList } from "@/core"
import type { Category, Tag } from "@/types/api"
import { BentoCard, EntityIcon, IconPicker } from "@/components/bento"
import { Button, EmptyState, Field, Input, ResponsiveModal, SegmentedControl } from "@/components/ui"
import { useDeleteEntry } from "./api"

const tabs = { expense: "支出分类", income: "收入分类", tags: "标签" }

export function CatalogIconManager() {
  const [tab, setTab] = useState<keyof typeof tabs>("expense")
  const [editor, show] = useState<Partial<Category>>()
  const [icon, setIcon] = useState("tag")
  const tags = tab === "tags"
  const path = tags ? "tags" : "categories"
  const rows = useApiList<Category | Tag>(tags ? path : path + "?type=" + tab)
  const [saving, setSaving] = useState(false)
  const remove = useDeleteEntry()
  const close = () => show(undefined)

  function open(row?: Category | Tag) {
    setIcon(row && "icon" in row ? row.icon : "tag")
    show(row ?? {})
  }

  const target = path + (editor?.id ? "/" + editor.id : "")

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get("name")).trim()
    const sortOrder = editor?.id ? (editor.sort_order ?? 0) : rows.length
    const body = tags ? { name } : { name, icon, sort_order: sortOrder, type: editor?.id ? undefined : tab }
    if (saving) return
    setSaving(true)
    void save(target, body, editor?.id ? "PUT" : "POST", close).finally(() => setSaving(false))
  }

  return (
    <BentoCard
      span={12}
      title={<SegmentedControl value={tab} items={tabs} onChange={setTab} className="[&>button]:max-sm:px-2.5 [&>button]:max-sm:text-[12.5px]" />}
      action={
        <Button variant="primary" size="sm" onClick={() => open()}>
          <Plus size={14} />
          新增
        </Button>
      }
    >
      {rows.length === 0 ? (
        <EmptyState
          kind="first-use"
          size="card"
          title={tags ? "暂无标签" : "暂无分类"}
          action={
            <Button variant="primary" size="sm" onClick={() => open()}>
              新增
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-4 gap-2.5 max-lg:grid-cols-3 max-md:grid-cols-2">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              aria-label={"编辑" + row.name}
              onClick={() => open(row)}
              className="group flex min-h-[58px] cursor-pointer items-center gap-2.5 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/55 px-3 py-2 text-left [@media(hover:hover)]:hover:border-[var(--edge-strong)] [@media(hover:hover)]:hover:bg-[var(--slot)] motion-safe:active:scale-[0.98] transition-[border-color,background-color,scale] duration-150"
            >
              <EntityIcon name={"icon" in row ? row.icon : "tag"} size="sm" className="bg-[var(--card)]" />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[var(--ink)]">{row.name}</span>
              <Pencil size={13} className="shrink-0 text-[var(--muted)] opacity-45 transition-opacity group-hover:opacity-100" />
            </button>
          ))}
        </div>
      )}

      {editor && (
        <ResponsiveModal title={(editor.id ? "编辑" : "新增") + (tags ? "标签" : "分类")} onClose={close}>
          <form className="grid gap-3.5" onSubmit={submit}>
            <Field label="名称">
              <Input required name="name" defaultValue={editor.name} />
            </Field>
            {!tags && (
              <Field label="图标">
                <IconPicker value={icon} onChange={setIcon} />
              </Field>
            )}
            <div className="mt-1 flex items-center justify-between gap-2 pt-1">
              <div>
                {editor.id && (
                  <Button disabled={saving} variant="danger" size="sm" onClick={() => remove(target, editor.name ?? "", close)}>
                    删除
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="soft" onClick={close}>
                  取消
                </Button>
                <Button loading={saving} type="submit" variant="primary">
                  保存
                </Button>
              </div>
            </div>
          </form>
        </ResponsiveModal>
      )}
    </BentoCard>
  )
}
