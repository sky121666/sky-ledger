import { onlineManager } from "@tanstack/react-query"
import { useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { EntityIcon, MoneyText } from "@/components/bento"
import { client, invalidateDomainQueries, notify, useApiQuery } from "@/core"
import { isBookMember, sessionVersion } from "@/platform/bookSession"
import { api } from "@/platform/bridge"
import type { Category, ListResponse, TemplateItem } from "@/types/api"

const subscribeOnline = (onChange: () => void) => onlineManager.subscribe(onChange)
const isOnline = () => onlineManager.isOnline()

export function WorkspaceTemplatesBar({ embedded = false }: { embedded?: boolean } = {}) {
  const online = useSyncExternalStore(subscribeOnline, isOnline, isOnline)
  return !online || isBookMember() ? null : <TemplateButtons embedded={embedded} />
}

function TemplateButtons({ embedded }: { embedded: boolean }) {
  const { data, isPending } = useApiQuery<ListResponse<TemplateItem>>("templates")
  const expCats = client.getQueryData<ListResponse<Category>>(["categories?type=expense"])?.items ?? []
  const incCats = client.getQueryData<ListResponse<Category>>(["categories?type=income"])?.items ?? []
  const catById = new Map([...expCats, ...incCats].map((c) => [c.id, c]))
  const templates = data?.items ?? []
  const [busy, setBusy] = useState(false)
  if (isPending) return <div aria-hidden className={embedded ? "h-9" : "mb-3 h-9"} />
  if (!templates.length) {
    return embedded ? (
      <p className="m-0 hidden text-xs leading-relaxed text-[var(--muted)] lg:block">
        输入金额与备注直接入账，在设置中添加常用模板可一键记账
      </p>
    ) : null
  }

  async function apply(template: TemplateItem) {
    if (busy || isBookMember()) return
    const version = sessionVersion()
    setBusy(true)
    try {
      const result = await api(`templates/${template.id}/apply`, "POST", {}) as { id?: number } | null
      if (version !== sessionVersion()) return
      void invalidateDomainQueries("templates")
      const message = `已记录「${template.name}」`
      const id = result?.id
      if (!id || !Number.isSafeInteger(id) || id < 1) return notify(message)
      let undone = false
      toast.success(message, {
        action: {
          label: "撤销",
          onClick: async () => {
            if (undone || version !== sessionVersion() || isBookMember()) return
            undone = true
            try {
              await api(`transactions/${id}`, "DELETE")
              void invalidateDomainQueries("templates")
              notify("已撤销")
            } catch {
              notify("撤销失败，请检查交易明细")
            }
          },
        },
      })
    } catch {
      notify("模板记账失败，请检查交易明细")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="group"
      aria-label="常用模板"
      className={embedded
        ? "scroll-none flex max-w-full gap-1.5 overflow-x-auto pr-3 lg:grid lg:grid-cols-2 lg:gap-2 lg:overflow-visible lg:pr-0"
        : "scroll-none mb-3 flex max-w-full gap-1.5 overflow-x-auto pr-3"}
    >
      {templates.slice(0, 6).map((template) => {
        const cat = template.category_id ? catById.get(template.category_id) : undefined
        const iconName = cat?.icon || (template.type === "transfer" ? "transfer" : "tag")
        const hint = !cat?.icon || cat.icon === "tag" ? (cat?.name || template.name) : undefined
        return (
          <button
            key={template.id}
            type="button"
            disabled={busy}
            onClick={() => void apply(template)}
            className={embedded
              ? "group flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-[11px] border border-[var(--edge)] bg-[var(--card)] px-2.5 text-[12px] text-[var(--ink)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-[var(--edge-strong)] hover:bg-[var(--card)] hover:shadow-[var(--shadow-card)] active:scale-[0.98] disabled:opacity-60 lg:h-10 lg:w-full lg:bg-[var(--bg)]/55"
              : "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] border border-[var(--edge)] bg-[var(--card)] px-2.5 text-[12px] text-[var(--ink)] transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/70 disabled:opacity-60"}
          >
            <EntityIcon name={iconName} color={cat?.color} hint={hint} size="sm" className="size-6 shrink-0 rounded-[7px] [&_svg]:size-3.5" />
            <span className="min-w-0 flex-1 truncate text-left font-medium">{template.name}</span>
            <MoneyText
              value={template.amount_cents}
              signed={template.type === "income"}
              className={`shrink-0 text-[11.5px] font-medium ${template.type === "income" ? "text-[var(--income)]" : "text-[var(--muted)]"}`}
            />
          </button>
        )
      })}
    </div>
  )
}
