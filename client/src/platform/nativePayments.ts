import { bookScope, isPrimaryBook, sessionCurrent } from "./bookSession"
import { App } from "@capacitor/app"
import { drainPendingNotifications, mobile, server } from "./bridge"

export type PendingPayment = {
  hash: string
  merchant: string
  amount_cents: number
  source: string
  created_at: string
}

const MAX_PENDING_PAYMENTS = 100

function storageKey(user: number): string {
  return isPrimaryBook() ? `sky_pending_payments_v2:${server()}:${user}` : "sky_pending_book:" + bookScope(server(), user)
}

function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export function localDateFromISO(iso: string): string {
  const trimmed = iso.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const parsed = new Date(trimmed)
  if (!Number.isNaN(parsed.getTime())) return formatLocalDate(parsed)
  return formatLocalDate(new Date())
}

export function formatPendingPaymentText(item: Pick<PendingPayment, "merchant" | "amount_cents">): string {
  const digits = String(item.amount_cents).padStart(3, "0")
  return [item.merchant.trim(), digits.slice(0, -2) + "." + digits.slice(-2) + "元"].filter(Boolean).join(" ")
}

function valid(item: unknown): item is PendingPayment {
  if (!item || typeof item !== "object") return false
  const p = item as Partial<PendingPayment>
  return typeof p.hash === "string" && !!p.hash && typeof p.merchant === "string" &&
    typeof p.source === "string" && typeof p.created_at === "string" &&
    typeof p.amount_cents === "number" && Number.isSafeInteger(p.amount_cents) && p.amount_cents > 0
}

export function loadPendingPayments(user: number): PendingPayment[] {
  try {
    const raw = localStorage.getItem(storageKey(user))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(valid).slice(-MAX_PENDING_PAYMENTS) : []
  } catch {
    return []
  }
}

function savePendingPayments(user: number, items: PendingPayment[]): PendingPayment[] {
  const capped = items.slice(-MAX_PENDING_PAYMENTS)
  try {
    if (capped.length) localStorage.setItem(storageKey(user), JSON.stringify(capped))
    else localStorage.removeItem(storageKey(user))
  } catch {
    /* ignore quota errors */
  }
  return capped
}

export function appendPendingPayments(user: number, incoming: PendingPayment[]): PendingPayment[] {
  const existing = loadPendingPayments(user)
  const seen = new Set(existing.map((i) => i.hash))
  const merged = [...existing]
  for (const item of incoming) {
    if (!valid(item) || seen.has(item.hash)) continue
    seen.add(item.hash)
    merged.push(item)
  }
  return savePendingPayments(user, merged)
}

export function removePendingPayment(user: number, hash: string): PendingPayment[] {
  return savePendingPayments(user, loadPendingPayments(user).filter((i) => i.hash !== hash))
}

export async function drainPendingPayments(): Promise<PendingPayment[]> {
  if (!mobile) return []
  try {
    const { items } = await drainPendingNotifications()
    return Array.isArray(items) ? items.filter(valid) : []
  } catch {
    return []
  }
}

export function listenPendingPayments(user: number, onChange: (items: PendingPayment[]) => void) {
  if (!mobile || !isPrimaryBook()) return
  let active = true
  let queue = Promise.resolve()
  const emit = () => {
    if (active) onChange(loadPendingPayments(user))
  }
  const refresh = () => {
    queue = queue.then(async () => {
      if (!active || !sessionCurrent()) return
      const fresh = await drainPendingPayments()
      if (!active || !sessionCurrent()) return
      if (fresh.length) appendPendingPayments(user, fresh)
      emit()
    }).catch(() => undefined)
  }
  emit()
  refresh()
  const handle = App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) refresh()
  }).catch(() => undefined)
  return () => {
    active = false
    void handle.then((h) => h?.remove()).catch(() => undefined)
  }
}
