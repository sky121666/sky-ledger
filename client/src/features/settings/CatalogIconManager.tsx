import { useState, type FormEvent } from "react"
import { Pencil, Plus, Sparkles } from "lucide-react"
import { client, notify, save, useApiList } from "@/core"
import { api } from "@/platform/bridge"
import type { Category, Tag } from "@/types/api"
import { BentoCard, ColorPicker, EntityIcon, IconPicker, resolveIconColor, resolveTagColors } from "@/components/bento"
import { Button, EmptyState, Field, Input, ResponsiveModal, SegmentedControl } from "@/components/ui"
import { useDeleteEntry } from "./api"

const catTabs = { expense: "支出分类", income: "收入分类" }
const allTabs = { expense: "支出分类", income: "收入分类", tags: "标签" }

export function CatalogIconManager({ mode }: { mode?: "categories" | "tags" } = {}) {
  const [tab, setTab] = useState<keyof typeof allTabs>(mode === "tags" ? "tags" : "expense")
  const [editor, show] = useState<Partial<Category & Tag>>()
  const [icon, setIcon] = useState("tag")
  const [color, setColor] = useState("")
  const [seeding, setSeeding] = useState(false)
  const activeTab: keyof typeof allTabs = mode === "tags" ? "tags" : mode === "categories" && tab === "tags" ? "expense" : tab
  const tags = activeTab === "tags"
  const path = tags ? "tags" : "categories"
  const rows = useApiList<Category | Tag>(tags ? path : path + "?type=" + activeTab)
  const [saving, setSaving] = useState(false)
  const remove = useDeleteEntry()
  const close = () => show(undefined)

  function open(row?: Category | Tag) {
    setIcon(row && "icon" in row ? row.icon : "tag")
    setColor(row?.color ?? "")
    show(row ?? {})
  }

  async function seedDefaults() {
    if (seeding) return
    setSeeding(true)
    try {
      const res = await api("categories/seed-defaults", "POST") as { added_categories?: number; added_tags?: number }
      await client.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("categories") || String(q.queryKey[0]).startsWith("tags") })
      const addedCats = res.added_categories ?? 0
      const addedTags = res.added_tags ?? 0
      if (addedCats === 0 && addedTags === 0) notify("常用分类与标签已齐全")
      else notify(`已补全 ${addedCats} 个常用分类、${addedTags} 个场景标签`)
    } catch (e) {
      notify(e instanceof Error ? e.message : "补全失败")
    } finally {
      setSeeding(false)
    }
  }

  const target = path + (editor?.id ? "/" + editor.id : "")

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get("name")).trim()
    const sortOrder = editor?.id ? (editor.sort_order ?? 0) : rows.length
    const body = tags
      ? { name, color }
      : { name, icon, color, sort_order: sortOrder, type: editor?.id ? undefined : activeTab }
    if (saving) return
    setSaving(true)
    void save(target, body, editor?.id ? "PUT" : "POST", close).finally(() => setSaving(false))
  }

  const headerTitle = mode === "tags" ? (
    <span className="text-[14px] font-semibold text-[var(--ink)]">场景标签</span>
  ) : mode === "categories" ? (
    <SegmentedControl
      value={activeTab === "income" ? "income" : "expense"}
      items={catTabs}
      onChange={(v) => setTab(v)}
      className="[&>button]:max-sm:px-2.5 [&>button]:max-sm:text-[12.5px]"
    />
  ) : (
    <SegmentedControl value={activeTab} items={allTabs} onChange={setTab} className="[&>button]:max-sm:px-2.5 [&>button]:max-sm:text-[12.5px]" />
  )

  return (
    <BentoCard
      span={12}
      title={headerTitle}
      action={
        <div className="flex items-center gap-1.5">
          <Button variant="soft" size="sm" loading={seeding} onClick={() => void seedDefaults()}>
            <Sparkles size={13} />
            补全常用
          </Button>
          <Button variant="primary" size="sm" onClick={() => open()}>
            <Plus size={14} />
            新增
          </Button>
        </div>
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
      ) : tags ? (
        <div className="flex flex-wrap gap-2.5 pt-1">
          {rows.map((row) => {
            const dotColor = resolveIconColor("tag", row.name, row.color)
            const tint = resolveTagColors(row.color)
            return (
              <button
                key={row.id}
                type="button"
                aria-label={"编辑" + row.name}
                onClick={() => open(row)}
                style={tint ? { backgroundColor: tint.backgroundColor, borderColor: tint.borderColor } : undefined}
                className="group inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-full border border-[var(--edge)] bg-[var(--slot)]/65 px-3.5 py-1.5 text-left [@media(hover:hover)]:hover:border-[var(--edge-strong)] [@media(hover:hover)]:hover:bg-[var(--slot)] motion-safe:active:scale-[0.97] transition-[border-color,background-color,scale] duration-150"
              >
                <span
                  aria-hidden
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="text-[13px] font-medium text-[var(--muted)]">#</span>
                <span className="text-[13.5px] font-medium text-[var(--ink)]">{row.name}</span>
                <Pencil size={12} className="ml-0.5 shrink-0 text-[var(--muted)] opacity-0 transition-opacity group-hover:opacity-80 max-md:opacity-55" />
              </button>
            )
          })}
        </div>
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
              <EntityIcon name={"icon" in row ? row.icon : "tag"} color={row.color} size="sm" className="bg-[var(--card)]" />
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
            <div className="flex items-end gap-2.5">
              {!tags && (
                <div className="min-w-0 flex-1">
                  <Field label="图标">
                    <IconPicker value={icon} color={color} onChange={setIcon} />
                  </Field>
                </div>
              )}
              <Field label="颜色">
                <ColorPicker value={color} onChange={setColor} />
              </Field>
            </div>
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
