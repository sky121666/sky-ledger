import type { AccountType, WidgetsBundle } from "@/types/api"

export interface SafeToSpendInput {
  liquidCents: number
  dueInstallmentsCents?: number
  dueSubscriptionsCents?: number
  savingsGapCents?: number
}

export interface SafeToSpendBreakdown {
  liquidCents: number
  dueInstallmentsCents: number
  dueSubscriptionsCents: number
  savingsGapCents: number
}

export interface SafeToSpendResult {
  safeCents: number
  obligationsCents: number
  breakdown: SafeToSpendBreakdown
}

const LIQUID_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set(["cash", "bank", "wallet"])

function toIntCents(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0
  return Math.trunc(value)
}

function toNonNegativeCents(value?: number): number {
  return Math.max(0, toIntCents(value))
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  const liquidCents = toIntCents(input.liquidCents)
  const dueInstallmentsCents = toNonNegativeCents(input.dueInstallmentsCents)
  const dueSubscriptionsCents = toNonNegativeCents(input.dueSubscriptionsCents)
  const savingsGapCents = toNonNegativeCents(input.savingsGapCents)
  const obligationsCents = dueInstallmentsCents + dueSubscriptionsCents + savingsGapCents
  return {
    safeCents: liquidCents - obligationsCents,
    obligationsCents,
    breakdown: {
      liquidCents,
      dueInstallmentsCents,
      dueSubscriptionsCents,
      savingsGapCents,
    },
  }
}

export function deriveSafeToSpendFromBundle(
  bundle: WidgetsBundle,
  options?: { dueSubscriptionsCents?: number; savingsGapCents?: number },
): SafeToSpendResult | null {
  const accounts = bundle.accounts_preview
  const hasAccounts = Array.isArray(accounts) && accounts.length > 0
  if (!hasAccounts && !bundle.net_worth) return null

  let liquidCents = 0
  if (hasAccounts) {
    const liquidAccounts = accounts.filter((a) => !a.is_liability && LIQUID_ACCOUNT_TYPES.has(a.type))
    if (liquidAccounts.length > 0) {
      liquidCents = liquidAccounts.reduce((sum, a) => sum + toIntCents(a.balance_cents), 0)
    } else if (bundle.net_worth) {
      liquidCents = Math.max(0, toIntCents(bundle.net_worth.total_assets_cents))
    }
  } else if (bundle.net_worth) {
    liquidCents = Math.max(0, toIntCents(bundle.net_worth.total_assets_cents))
  }

  return computeSafeToSpend({
    liquidCents,
    dueInstallmentsCents: bundle.alerts?.upcoming_bills_cents ?? 0,
    dueSubscriptionsCents: options?.dueSubscriptionsCents ?? 0,
    savingsGapCents: options?.savingsGapCents ?? 0,
  })
}

export function formatSafeToSpendFormula(
  result: SafeToSpendResult,
  formatMoney: (cents: number) => string,
  hidden = false,
): string {
  const { breakdown } = result
  const show = (cents: number) => (hidden ? "••••" : formatMoney(cents))
  const parts = [
    `活期 ${show(breakdown.liquidCents)}`,
    `本月待还 ${show(breakdown.dueInstallmentsCents)}`,
    `固定订阅 ${show(breakdown.dueSubscriptionsCents)}`,
  ]
  if (breakdown.savingsGapCents > 0) {
    parts.push(`储蓄缺口 ${show(breakdown.savingsGapCents)}`)
  }
  return parts.join(" - ")
}
