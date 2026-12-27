import { useEffect, useState } from "react"
import { Link, useInRouterContext, useLocation, useSearchParams } from "react-router-dom"
import { Plus } from "lucide-react"
import { BentoGrid, PageTopBar } from "@/components/bento"
import { Button, SegmentedControl, buttonVariants } from "@/components/ui"
import type { Tab, Entry } from "./api"
import { LiabilityHero } from "./LiabilityHero"
import { PlanGrid } from "./PlanGrid"
import { LendingGrid } from "./LendingGrid"
import { LiabilityModals, type LiabilitySeed } from "./LiabilityModals"

type Editor = { row?: Entry; pay: boolean; seed?: LiabilitySeed }

type IntentKind = "plan" | "lending"
type SetEditor = (editor: Editor) => void

function useLiabilityIntent(kind: IntentKind, setEditor: SetEditor) {
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const intent = params.get("intent")
    if (intent !== kind) return
    const cleaned = new URLSearchParams(params)
    const take = (key: string) => {
      cleaned.delete(key)
      return params.get(key)?.trim() || undefined
    }
    const positive = (key: string) => {
      const raw = take(key) ?? ""
      const n = Number(raw)
      return /^\d+$/.test(raw) && Number.isSafeInteger(n) && n > 0 ? n : undefined
    }
    cleaned.delete("intent")
    const note = take("note")
    const seed: LiabilitySeed = intent === "plan" ? {
      name: take("name"), total_cents: positive("total_cents"), total_periods: positive("periods"),
      installment_cents: positive("installment_cents"), note,
    } : {
      counterparty: take("counterparty"), direction: take("direction") === "borrowed" ? "borrowed" : "lent",
      principal_cents: positive("amount_cents"), note,
    }
    setEditor({ pay: false, seed })
    setParams(cleaned, { replace: true })
  }, [params, setParams, kind, setEditor])
}

function LiabilityIntent({ kind, setEditor }: { kind: IntentKind; setEditor: SetEditor }) {
  useLiabilityIntent(kind, setEditor)
  return null
}

const linkStyle = buttonVariants({ variant: "soft", size: "sm" })

function LiabilityView({ tab }: { tab: Tab }) {
  const routed = useInRouterContext()
  const plans = tab === "plans"
  const [editor, setEditor] = useState<Editor>()
  const open = (row?: Entry, pay = false) => setEditor({ row, pay })
  return (
    <>
      {routed && <LiabilityIntent kind={plans ? "plan" : "lending"} setEditor={setEditor} />}
      <PageTopBar title={plans ? "分期计划" : "往来借条"}>
        {routed && (plans ? (
          <>
            <Link className={linkStyle} to="/tools/cards">信用卡账单</Link>
            <Link className={linkStyle} to="/tools/lendings">往来借条</Link>
          </>
        ) : (
          <Link className={linkStyle} to="/tools/installments">分期计划</Link>
        ))}
        <Button variant="primary" onClick={() => open()}>
          <Plus size={15} strokeWidth={1.75} />
          {plans ? "新增分期" : "新增借贷"}
        </Button>
      </PageTopBar>
      {!plans && routed && (
        <p className="mb-3 text-xs leading-relaxed text-[var(--muted)]">
          用于纯借钱/还钱的往来借条；消费关联的垫付或多人分账请前往{" "}
          <Link to="/tools/sharing" className="font-medium text-[var(--accent-ink)] underline-offset-2 hover:underline">
            报销与 AA 分摊
          </Link>
        </p>
      )}
      <BentoGrid>
        <LiabilityHero tab={tab} />
        {plans ? <PlanGrid open={open} /> : <LendingGrid open={open} />}
      </BentoGrid>
      {editor && <LiabilityModals tab={tab} {...editor} close={() => setEditor(undefined)} />}
    </>
  )
}

const LIABILITY_TABS = { plans: "分期计划", lendings: "往来借条" } as const

export function LiabilitiesTool() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const [editor, setEditor] = useState<Editor>()
  const paramTab = params.get("tab")
  const paramIntent = params.get("intent")
  const [tab, setTabState] = useState<Tab>(() =>
    paramTab === "lendings" || paramIntent === "lending" ? "lendings" : "plans",
  )
  useEffect(() => {
    if (paramTab === "lendings" || paramIntent === "lending") setTabState("lendings")
    else if (paramTab === "plans" || paramIntent === "plan") setTabState("plans")
  }, [paramTab, paramIntent])
  const plans = tab === "plans"
  const open = (row?: Entry, pay = false) => setEditor({ row, pay })
  function setTab(nextTab: Tab) {
    setEditor(undefined)
    setTabState(nextTab)
    const next = new URLSearchParams(params)
    if (nextTab === "lendings") next.set("tab", "lendings")
    else next.delete("tab")
    next.delete("intent")
    setParams(next, { replace: true, state })
  }
  return (
    <>
      <LiabilityIntent kind={plans ? "plan" : "lending"} setEditor={setEditor} />
      <PageTopBar title="分期借贷">
        {plans && <Link className={linkStyle} to="/tools/cards">信用卡账单</Link>}
        <Button variant="primary" onClick={() => open()}>
          <Plus size={15} strokeWidth={1.75} />
          {plans ? "新增分期" : "新增借贷"}
        </Button>
      </PageTopBar>
      <div className="mb-4">
        <SegmentedControl value={tab} onChange={setTab} items={LIABILITY_TABS} />
      </div>
      {!plans && (
        <p className="mb-3 text-xs leading-relaxed text-[var(--muted)]">
          用于纯借钱/还钱的往来借条；消费关联的垫付或多人分账请前往{" "}
          <Link to="/tools/sharing" className="font-medium text-[var(--accent-ink)] underline-offset-2 hover:underline">
            报销与 AA 分摊
          </Link>
        </p>
      )}
      <BentoGrid>
        <LiabilityHero tab={tab} />
        {plans ? <PlanGrid open={open} /> : <LendingGrid open={open} />}
      </BentoGrid>
      {editor && <LiabilityModals tab={tab} {...editor} close={() => setEditor(undefined)} />}
    </>
  )
}

export function InstallmentsTool() {
  return <LiabilityView tab="plans" />
}

export function LendingsTool() {
  return <LiabilityView tab="lendings" />
}
