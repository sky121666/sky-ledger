import { onlineManager } from "@tanstack/react-query"
import { useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { MoneyText } from "@/components/bento"
import { invalidateDomainQueries, notify, useApiQuery } from "@/core"
import { isBookMember, sessionVersion } from "@/platform/bookSession"
import { api } from "@/platform/bridge"
import type { ListResponse, TemplateItem } from "@/types/api"

const subscribeOnline = (onChange: () => void) => onlineManager.subscribe(onChange)
const isOnline = () => onlineManager.isOnline()

export function WorkspaceTemplatesBar({ embedded = false }: { embedded?: boolean } = {}) {
  const online = useSyncExternalStore(subscribeOnline, isOnline, isOnline)
  return !online || isBookMember() ? null : <TemplateButtons embedded={embedded} />
}

function TemplateButtons({ embedded }: { embedded: boolean }) {
  const { data, isPending } = useApiQuery<ListResponse<TemplateItem>>("templates")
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
        ? "scroll-none flex max-w-full gap-2 overflow-x-auto pr-3 lg:flex-wrap lg:overflow-visible lg:pr-0"
        : "scroll-none mb-3 flex max-w-full gap-2 overflow-x-auto pr-3"}
    >
      {templates.slice(0, 6).map(template => (
        <button key={template.id} type="button" disabled={busy} onClick={() => void apply(template)}
          className="flex min-h-9 shrink-0 items-center gap-2 rounded-full border border-[var(--edge)] bg-[var(--card)] px-3 text-xs text-[var(--ink)] shadow-[var(--shadow-card)] transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60 disabled:opacity-60">
          <span className="max-w-36 truncate font-medium">{template.name}</span>
          <MoneyText value={template.amount_cents} className="font-medium text-[var(--muted)]" />
        </button>
      ))}
    </div>
  )
}
