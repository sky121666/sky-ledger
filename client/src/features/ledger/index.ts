import { lazy } from "react"

export { Ledger, Quick } from "./Page"
export { PendingPaymentsBanner, PendingPaymentList, type PendingPaymentsProps } from "./PendingPaymentsBanner"
export { DuplicateSuspectList, useDuplicateSuspects } from "./DuplicateSuspectBanner"
export { RecentTransactionDetail } from "@/features/transactions"
export { useQuickDialog } from "./useQuickDialog"
export {
  computeSafeToSpend,
  deriveSafeToSpendFromBundle,
  formatSafeToSpendFormula,
  type SafeToSpendBreakdown,
  type SafeToSpendInput,
  type SafeToSpendResult,
} from "./safeToSpend"

export { compressReceiptImage, type CompressedReceipt } from "@/lib/receiptImage"

export const LazyQuick = lazy(() => import("./QuickEntryModal").then((m) => ({ default: m.Quick })))
