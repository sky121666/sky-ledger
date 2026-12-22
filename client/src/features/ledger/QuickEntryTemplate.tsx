import { useState } from "react"
import { StickyNote } from "lucide-react"
import { Button, Popover, PopoverContent, PopoverTrigger } from "@/components/ui"
import { MoneyText } from "@/components/bento"
import { useApiQuery } from "@/core"
import type { TemplateItem } from "@/types/api"

export function QuickEntryTemplate({ onApply }: { onApply: (item: TemplateItem) => void }) {
  const [open, setOpen] = useState(false)
  const { data, isLoading, isError } = useApiQuery<{ items: TemplateItem[] }>(open ? "templates" : "")
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="soft"><StickyNote size={14} />模板</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(82vw,300px)]">
        <p className="px-2 py-1 text-[12px] text-[var(--muted)]">
          {isLoading ? "正在读取模板…" : isError ? "读取模板失败" : !data?.items.length ? "暂无模板" : "选择模板填入金额、分类、账户、标签和备注"}
        </p>
        <div className="grid max-h-[35dvh] gap-1 overflow-y-auto">
          {data?.items.map((item) => (
            <Button key={item.id} variant="ghost" className="justify-between" onClick={() => { onApply(item); setOpen(false) }}>
              <span className="truncate">{item.name}</span>
              <MoneyText value={item.amount_cents} />
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
