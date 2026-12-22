import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { accountKindLabels, cn, useApp } from "@/core"
import { BentoCard, BentoGrid, BentoSkeleton, EntityIcon, MoneyText, PageTopBar } from "@/components/bento"
import { Badge, Button, EmptyState, Switch, useDelayedFlag } from "@/components/ui"
import { AccountDetailPanel } from "./AccountDetailPanel"
import { AccountAdjustModal, AccountFormModal } from "./AccountModals"
import type { Account } from "@/types/api"
import { Quick } from "@/features/ledger"
import { isLiabilityType, useAccounts } from "./api"
import { NetWorthBanner } from "./NetWorthBanner"

type ModalMode = "create" | "edit" | "adjust" | null

export function Accounts() {
  const hidden = useApp().prefs.hide_amounts
  const [searchParams] = useSearchParams()
  const paramAccountId = Number(searchParams.get("account_id")) || 0
  const [prevParamId, setPrevParamId] = useState(paramAccountId)
  const [selectedId, setSelectedId] = useState(paramAccountId)
  if (prevParamId !== paramAccountId) {
    setPrevParamId(paramAccountId)
    if (paramAccountId > 0) setSelectedId(paramAccountId)
  }
  const [includeArchived, setIncludeArchived] = useState(false)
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
        <Button variant="primary" onClick={() => setModal("create")}>
          <Plus size={15} />
          新增账户
        </Button>
      </PageTopBar>

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[360px]" />
      ) : !data ? (
        <EmptyState kind="failed" title="账户数据暂不可用" description={error?.message ?? "请联网后重试"}
          action={<Button onClick={() => void refetch()}>重试</Button>}
          secondaryAction={includeArchived && <Button onClick={() => setIncludeArchived(false)}>仅看未归档账户</Button>}
        />
      ) : (
        <BentoGrid>
          <NetWorthBanner netWorth={data.net_worth} accounts={items} />

          <BentoCard
            span={5}
            title="我的账户"
            action={
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--muted)] select-none">
                <span>含归档</span>
                <Switch
                  checked={includeArchived}
                  onCheckedChange={setIncludeArchived}
                  aria-label="包含归档账户"
                />
              </label>
            }
          >
            {items.length === 0 ? (
              <EmptyState kind="first-use" size="card" title="暂无账户" className="py-10" />
            ) : (
              <div className={cn("flex flex-col gap-1.5 transition-opacity duration-150", dimList && "opacity-70")}>
                {items.map((item) => {
                  const selected = activeAccount?.id === item.id
                  const archived = Boolean(item.is_archived)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                        selected
                          ? "border-[var(--edge-strong)] bg-[var(--slot)] shadow-[var(--shadow-key)]"
                          : "border-transparent bg-transparent hover:bg-[var(--slot)]/65",
                        archived && "opacity-65",
                      )}
                    >
                      <EntityIcon name={item.icon} size="md" className={selected ? "bg-[var(--card)]" : undefined} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-semibold text-[var(--ink)]">{item.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge tone="neutral" className={selected ? "bg-[var(--card)]" : undefined}>
                            {accountKindLabels[item.type] ?? item.type}
                          </Badge>
                          {archived && (
                            <Badge tone="neutral" className={selected ? "bg-[var(--card)]" : undefined}>
                              已归档
                            </Badge>
                          )}
                        </div>
                      </div>
                      <MoneyText
                        value={item.balance_cents}
                        className="shrink-0 text-[14px] text-[var(--ink)]"
                      />
                    </button>
                  )
                })}
              </div>
            )}
          </BentoCard>

          <AccountDetailPanel
            account={activeAccount}
            onRepay={setRepay}
            onEdit={() => setModal("edit")}
            onAdjust={() => setModal("adjust")}
            onCreate={() => setModal("create")}
            onDeleted={() => setSelectedId(0)}
          />
        </BentoGrid>
      )}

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
