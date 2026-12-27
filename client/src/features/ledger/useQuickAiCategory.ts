import { useRef, useState } from "react"
import { searchIconCatalog, type IconGroup } from "@/components/bento"
import { client, invalidateDomainQueries, notify } from "@/core"
import { api } from "@/platform/bridge"
import { isBookMember } from "@/platform/bookSession"
import type { Category, QuickEntryDraft } from "@/types/api"
import type { useQuickDraft } from "./useQuickDraft"

type Draft = ReturnType<typeof useQuickDraft>
type CategoryType = "expense" | "income"
type PendingCategory = { key: string; name: string; type: CategoryType }

const GROUP_COLORS: Record<IconGroup, string> = {
  "饮食": "amber",
  "出行": "blue",
  "购物": "rose",
  "居家": "indigo",
  "数码": "indigo",
  "健康": "teal",
  "文教": "purple",
  "金融社交": "emerald",
}

function inferIconAndColor(name: string) {
  const hit = searchIconCatalog(name)[0]
  if (!hit || hit.name === "tag") return { icon: "tag", color: "" }
  return { icon: hit.name, color: GROUP_COLORS[hit.group] ?? "" }
}

export function useQuickAiCategory(
  draft: Draft,
  applyAI: (result: QuickEntryDraft) => void,
  autoCreate: boolean,
) {
  const [pending, setPending] = useState<PendingCategory | null>(null)
  const [creating, setCreating] = useState(false)
  const inFlight = useRef(false)
  const latestRef = useRef({ key: draft.idempotencyKey, type: draft.type })
  latestRef.current = { key: draft.idempotencyKey, type: draft.type }

  async function createAndSelect(name: string, catType: CategoryType, targetKey: string, isAuto: boolean) {
    if (inFlight.current) return
    inFlight.current = true
    setCreating(true)
    try {
      const targetCats = catType === "income" ? draft.incomeCats : draft.expenseCats
      const { icon, color } = inferIconAndColor(name)
      const created = (await api("categories", "POST", {
        name,
        type: catType,
        icon,
        color,
        sort_order: targetCats.length,
      })) as Category
      const listKey = `categories?type=${catType}`
      client.setQueryData<{ items: Category[] }>([listKey], (prev) => {
        const items = prev?.items ?? []
        if (items.some((item) => item.id === created.id)) return prev
        return { items: [...items, created] }
      })
      await invalidateDomainQueries("categories")
      if (latestRef.current.key === targetKey && latestRef.current.type === catType) {
        draft.update({ categoryId: created.id, categoryChosen: true })
      }
      setPending(null)
      notify(
        isAuto ? `已自动新建分类「${created.name}」` : `已新建分类「${created.name}」`,
        isAuto ? {
          duration: 6000,
          action: {
            label: "撤销",
            onClick: () => {
              void api(`categories/${created.id}`, "DELETE")
                .then(async () => {
                  await invalidateDomainQueries("categories")
                  if (latestRef.current.key === targetKey) {
                    draft.update({ categoryId: null, categoryChosen: false })
                  }
                  notify(`已撤销分类「${created.name}」`)
                })
                .catch((err) => notify(err instanceof Error ? err.message : "撤销失败"))
            },
          },
        } : undefined,
      )
    } catch (error) {
      notify(error instanceof Error ? error.message : "新建分类失败")
    } finally {
      inFlight.current = false
      setCreating(false)
    }
  }

  function apply(result: QuickEntryDraft) {
    const keepChosen = draft.categoryChosen && draft.type === result.type
    applyAI(result)
    if (result.type === "expense" || result.type === "income") {
      latestRef.current = { key: draft.idempotencyKey, type: result.type }
    }
    if (keepChosen || isBookMember() || result.type === "transfer") {
      setPending(null)
      return
    }
    const suggestedName = result.suggested_category_name?.trim() ?? ""
    if (!suggestedName || (result.suggested_category_id && result.suggested_category_id > 0)) {
      setPending(null)
      return
    }
    const targetCats = result.type === "income" ? draft.incomeCats : draft.expenseCats
    const exists = targetCats.some((cat) => cat.name.trim().toLowerCase() === suggestedName.toLowerCase())
    if (exists) {
      setPending(null)
      return
    }
    if (autoCreate) {
      setPending(null)
      void createAndSelect(suggestedName, result.type, draft.idempotencyKey, true)
    } else {
      setPending({ key: draft.idempotencyKey, name: suggestedName, type: result.type })
    }
  }

  const activePending = pending &&
    pending.key === draft.idempotencyKey &&
    pending.type === draft.type &&
    !draft.categories.some((cat) => cat.name.trim().toLowerCase() === pending.name.toLowerCase())
    ? pending
    : null

  function createPending() {
    if (!activePending) return
    void createAndSelect(activePending.name, activePending.type, activePending.key, false)
  }

  return { apply, pending: activePending, creating, createPending }
}
