import { useState } from "react"
import { Play, Plus, Trash2 } from "lucide-react"
import { CleanRow, MoneyText } from "@/components/bento"
import { Badge, Button, ResponsiveModal, useConfirm } from "@/components/ui"
import type { RecurringItem } from "@/types/api"
import { applyLibraryItem, deleteLibraryItem, useLibraryItems } from "./api"
import { Quick } from "./QuickEntryModal"

const freqLabel: Record<string, string> = {
  monthly: "每月",
  weekly: "每周",
  daily: "每日",
}

export function TemplatesModal({
  mode,
  close,
}: {
  mode: "templates" | "recurring"
  close: () => void
}) {
  const isTemplate = mode === "templates"
  const list = useLibraryItems(mode)
  const confirm = useConfirm()
  const [creating, setCreating] = useState(false)
  const [applyingId, setApplyingId] = useState<number | null>(null)

  const handleApply = async (id: number) => {
    setApplyingId(id)
    try {
      await applyLibraryItem(mode, id)
    } finally {
      setApplyingId((cur) => (cur === id ? null : cur))
    }
  }

  const handleDelete = async (id: number, name: string) => {
    const ok = await confirm({
      title: `删除${isTemplate ? "模板" : "周期记账"}「${name}」？`,
      confirmLabel: "删除",
      destructive: true,
    })
    if (ok) await deleteLibraryItem(mode, id)
  }

  return (
    <>
      <ResponsiveModal title={isTemplate ? "记账模板" : "周期记账"} onClose={close}>
        <div className="mb-3 flex justify-end">
          <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
            <Plus size={14} />
            <span>新建</span>
          </Button>
        </div>
        {list.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--muted)]">
            {isTemplate ? "暂无模板" : "暂无周期规则"}
          </p>
        ) : (
          <div className="flex flex-col">
            {list.map((item) => {
              const freq = "frequency" in item ? freqLabel[(item as RecurringItem).frequency] : ""
              return (
                <CleanRow
                  key={item.id}
                  title={
                    <span className="flex items-center gap-2">
                      <span className="truncate">{item.name}</span>
                      {freq && <Badge tone="neutral">{freq}</Badge>}
                    </span>
                  }
                  sub={<MoneyText value={item.amount_cents} className="text-[12.5px]" />}
                >
                  <Button
                    variant="accent"
                    size="sm"
                    loading={applyingId === item.id}
                    onClick={() => void handleApply(item.id)}
                  >
                    <Play size={12} />
                    <span>记一笔</span>
                  </Button>
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label="删除"
                    onClick={() => void handleDelete(item.id, item.name)}
                  >
                    <Trash2 size={15} />
                  </Button>
                </CleanRow>
              )
            })}
          </div>
        )}
      </ResponsiveModal>
      {creating && <Quick mode={mode} close={() => setCreating(false)} />}
    </>
  )
}
