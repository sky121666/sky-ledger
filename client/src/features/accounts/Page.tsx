import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { useApp } from "@/core"
import { BentoSkeleton, PageTopBar } from "@/components/bento"
import { Button, EmptyState, ResponsiveModal, useDelayedFlag } from "@/components/ui"
import { Quick } from "@/features/ledger"
import type { Account } from "@/types/api"
import { isLiabilityType, useAccounts } from "./api"
import { AccountDetailPanel } from "./AccountDetailPanel"
import { AccountAdjustModal, AccountFormModal } from "./AccountModals"
import { AccountOverviewCanvas } from "./AccountOverviewCanvas"
import type { AccountRowActions } from "./AccountRowMenu"
import { AccountSidebarList } from "./AccountSidebarList"
import { useDesktopWorkbench } from "./useDesktopWorkbench"

type ModalState =
  | { mode: "create" }
  | { mode: "edit" | "adjust"; account: Account }
  | null

export function Accounts() {
  const hidden = useApp().prefs.hide_amounts
  const isDesktop = useDesktopWorkbench()
  const [searchParams, setSearchParams] = useSearchParams()
  const paramAccountId = Number(searchParams.get("account_id")) || 0
  const paramOverview = searchParams.get("overview") === "1"
  const [prevParamId, setPrevParamId] = useState(paramAccountId)
  const [prevParamOverview, setPrevParamOverview] = useState(paramOverview)
  const [detailId, setDetailId] = useState(paramAccountId)
  const [overviewOpen, setOverviewOpen] = useState(paramOverview)
  if (prevParamId !== paramAccountId) {
    setPrevParamId(paramAccountId)
    if (paramAccountId > 0) setDetailId(paramAccountId)
  }
  if (prevParamOverview !== paramOverview) {
    setPrevParamOverview(paramOverview)
    if (paramOverview) setOverviewOpen(true)
  }
  const [includeArchived, setIncludeArchived] = useState(false)
  const [entryDraft, setEntryDraft] = useState<{ type: "transfer"; account_id: number } | null>(null)
  const [repay, setRepay] = useState<Account | null>(null)
  const [modal, setModal] = useState<ModalState>(null)
  const { data, error, isLoading, isFetching, refetch } = useAccounts(includeArchived)

  const items = data?.items ?? []
  const detailAccount = detailId > 0 ? items.find((r) => r.id === detailId) : undefined
  const closeModal = () => setModal(null)
  const closeOverview = () => {
    setOverviewOpen(false)
    if (searchParams.has("overview")) {
      const next = new URLSearchParams(searchParams)
      next.delete("overview")
      setSearchParams(next, { replace: true })
    }
  }
  const closeDetail = () => {
    setDetailId(0)
    if (searchParams.has("account_id")) {
      const next = new URLSearchParams(searchParams)
      next.delete("account_id")
      setSearchParams(next, { replace: true })
    }
  }
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  const dimList = useDelayedFlag(isFetching && !!data, 240, 300)

  const rowActions: AccountRowActions = {
    canTransfer: (acc) => items.some((a) => !a.is_archived && a.id !== acc.id),
    onTransfer: (acc) => setEntryDraft({ type: "transfer", account_id: acc.id }),
    onRepay: (acc) => setRepay(acc),
    onEdit: (acc) => setModal({ mode: "edit", account: acc }),
    onAdjust: (acc) => setModal({ mode: "adjust", account: acc }),
    onDeleted: (acc) => { if (detailId === acc.id) closeDetail() },
  }
  const detailProps = detailAccount ? {
    account: detailAccount,
    onTransfer: rowActions.onTransfer,
    canTransfer: rowActions.canTransfer(detailAccount),
    onRepay: rowActions.onRepay,
    onEdit: () => rowActions.onEdit(detailAccount),
    onAdjust: () => rowActions.onAdjust(detailAccount),
    onCreate: () => setModal({ mode: "create" }),
    onDeleted: () => rowActions.onDeleted(detailAccount),
  } : null

  return (
    <>
      <PageTopBar title="账户">
        <Button variant={!isLoading && items.length === 0 ? "primary" : "secondary"} onClick={() => setModal({ mode: "create" })}>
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
      ) : items.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-8 shadow-[var(--shadow-card)]">
          <EmptyState kind="first-use" title="暂无账户" action={
            <Button variant="primary" size="sm" onClick={() => setModal({ mode: "create" })}>
              <Plus size={15} />新增账户
            </Button>
          } />
        </div>
      ) : (
        <div className={isDesktop ? "lg:grid lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start lg:gap-5" : undefined}>
          <AccountSidebarList
            mode={isDesktop ? (detailAccount ? "detail" : "overview") : undefined}
            onOverview={isDesktop ? closeDetail : () => setOverviewOpen(true)}
            netWorth={data.net_worth}
            accounts={items}
            activeAccountId={isDesktop ? detailAccount?.id : undefined}
            onSelectAccount={(id) => setDetailId(id)}
            includeArchived={includeArchived}
            onIncludeArchivedChange={setIncludeArchived}
            dimmed={dimList}
            actions={rowActions}
          />
          {isDesktop && (
            <div className="min-w-0 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-card)]">
              {detailProps ? (
                <AccountDetailPanel {...detailProps} onBack={closeDetail} />
              ) : (
                <AccountOverviewCanvas
                  accounts={items}
                  netWorth={data.net_worth}
                  onSelectAccount={(id) => setDetailId(id)}
                />
              )}
            </div>
          )}
        </div>
      )}

      {!isDesktop && overviewOpen && data && (
        <ResponsiveModal title="资产构成与总览" onClose={closeOverview}>
          <AccountOverviewCanvas accounts={items} netWorth={data.net_worth} onSelectAccount={(id) => {
            closeOverview()
            setDetailId(id)
          }} />
        </ResponsiveModal>
      )}
      {!isDesktop && detailProps && (
        <ResponsiveModal title={detailProps.account.name} onClose={closeDetail}>
          <AccountDetailPanel embedded {...detailProps} />
        </ResponsiveModal>
      )}
      {entryDraft && <Quick initial={entryDraft} close={() => setEntryDraft(null)} />}
      {repay && (
        <Quick
          close={() => setRepay(null)}
          initial={{
            type: "transfer",
            account_id: items.find((a) => !a.is_archived && !isLiabilityType(a.type))?.id ?? 0,
            to_account_id: repay.id,
            ...(hidden ? {} : { amount_cents: repay.balance_cents }),
            remark: `还款 ${repay.name}`,
          }}
        />
      )}
      {modal?.mode === "create" && <AccountFormModal key="create" onClose={closeModal} />}
      {modal?.mode === "edit" && (
        <AccountFormModal key={`edit-${modal.account.id}`} account={modal.account} onClose={closeModal} />
      )}
      {modal?.mode === "adjust" && (
        <AccountAdjustModal key={`adjust-${modal.account.id}`} account={modal.account} onClose={closeModal} />
      )}
    </>
  )
}
