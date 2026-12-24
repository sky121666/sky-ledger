import { useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { useApp } from "@/core"
import { BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, EmptyState, useDelayedFlag } from "@/components/ui"
import { AccountSidebarList } from "./AccountSidebarList"
import { AccountDetailPanel } from "./AccountDetailPanel"
import { AccountAdjustModal, AccountFormModal } from "./AccountModals"
import type { Account } from "@/types/api"
import { Quick } from "@/features/ledger"
import { isLiabilityType, useAccounts } from "./api"
import { AccountOverviewCanvas } from "./AccountOverviewCanvas"

type ModalMode = "create" | "edit" | "adjust" | null

export function Accounts() {
  const hidden = useApp().prefs.hide_amounts
  const [searchParams] = useSearchParams()
  const paramAccountId = Number(searchParams.get("account_id")) || 0
  const [prevParamId, setPrevParamId] = useState(paramAccountId)
  const [selectedId, setSelectedId] = useState(paramAccountId)
  const [mode, setMode] = useState<"overview" | "detail">("detail")
  const detailRef = useRef<HTMLDivElement>(null)
  function scrollToDetailOnMobile() {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }))
    }
  }
  function selectAccount(id: number) {
    setSelectedId(id)
    setMode("detail")
  }
  if (prevParamId !== paramAccountId) {
    setPrevParamId(paramAccountId)
    if (paramAccountId > 0) selectAccount(paramAccountId)
  }
  const [includeArchived, setIncludeArchived] = useState(false)
  const [entryDraft, setEntryDraft] = useState<{ type: "expense" | "transfer"; account_id: number } | null>(null)
  const [repay, setRepay] = useState<Account | null>(null)
  const [modal, setModal] = useState<ModalMode>(null)
  const { data, error, isLoading, isFetching, refetch } = useAccounts(includeArchived)

  const items = data?.items ?? []
  const activeAccount = items.find((r) => r.id === selectedId) ?? items[0]
  const closeModal = () => setModal(null)
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  const dimList = useDelayedFlag(isFetching && !!data, 240, 300)

  return (
    <>
      <PageTopBar title="账户">
        <Button variant={!isLoading && items.length === 0 ? "primary" : "secondary"} onClick={() => setModal("create")}>
          <Plus size={15} />
          新增账户
        </Button>
      </PageTopBar>

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[560px]" />
      ) : !data ? (
        <EmptyState kind="failed" title="账户数据暂不可用" description={error?.message ?? "请联网后重试"}
          action={<Button onClick={() => void refetch()}>重试</Button>}
          secondaryAction={includeArchived && <Button onClick={() => setIncludeArchived(false)}>仅看未归档账户</Button>}
        />
      ) : (
        <div className="grid min-h-[calc(100dvh-132px)] grid-cols-1 overflow-hidden rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] lg:grid-cols-[312px_minmax(0,1fr)]">
          <AccountSidebarList
            mode={mode}
            onOverview={() => {
              setMode("overview")
              scrollToDetailOnMobile()
            }}
            netWorth={data.net_worth}
            accounts={items}
            activeAccountId={activeAccount?.id}
            onFilterSelect={selectAccount}
            onSelectAccount={id => {
              selectAccount(id)
              scrollToDetailOnMobile()
            }}
            includeArchived={includeArchived}
            onIncludeArchivedChange={setIncludeArchived}
            dimmed={dimList}
          />

          <div ref={detailRef} className="min-w-0 scroll-mt-16">
            {mode === "overview" ? (
              <AccountOverviewCanvas accounts={items} netWorth={data.net_worth} onSelectAccount={selectAccount} />
            ) : (
              <AccountDetailPanel
                account={activeAccount}
                onQuick={acc => setEntryDraft({ type: "expense", account_id: acc.id })}
                onTransfer={acc => setEntryDraft({ type: "transfer", account_id: acc.id })}
                canTransfer={items.some(a => !a.is_archived && a.id !== activeAccount?.id)}
                onRepay={setRepay}
                onEdit={() => setModal("edit")}
                onAdjust={() => setModal("adjust")}
                onCreate={() => setModal("create")}
                onDeleted={() => setSelectedId(0)}
              />
            )}
          </div>
        </div>
      )}

      {entryDraft && <Quick initial={entryDraft} close={() => setEntryDraft(null)} />}
      {repay && (
        <Quick
          close={() => setRepay(null)}
          initial={{
            type: "transfer",
            // Quick 对 null 自动选择首个账户，0 保持未选并触发提交校验。
            account_id: items.find((a) => !a.is_archived && !isLiabilityType(a.type))?.id ?? 0,
            to_account_id: repay.id,
            ...(hidden ? {} : { amount_cents: repay.balance_cents }),
            remark: `还款 ${repay.name}`,
          }}
        />
      )}
      {modal === "create" && <AccountFormModal key="create" onClose={closeModal} />}
      {modal === "edit" && activeAccount && (
        <AccountFormModal key={`edit-${activeAccount.id}`} account={activeAccount} onClose={closeModal} />
      )}
      {modal === "adjust" && activeAccount && (
        <AccountAdjustModal key={`adjust-${activeAccount.id}`} account={activeAccount} onClose={closeModal} />
      )}
    </>
  )
}
