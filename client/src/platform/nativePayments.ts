import { bookScope, isPrimaryBook, principalId, server, sessionCurrent, sessionVersion } from "./bookSession"
import { App } from "@capacitor/app"
import { android, bindPaymentScope, ledgerPlugin } from "./ledgerNative"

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

type Inbox = { items: PendingPayment[]; received: string[] }

function readInbox(key: string): Inbox {
  const raw = localStorage.getItem(key)
  if (raw === null) return { items: [], received: [] }
  // 旧前端数组已有服务器与账本归属。首次成功写入时才升级，损坏的缓存不能被空数组覆盖。
  const parsed = JSON.parse(raw)
  const inbox = Array.isArray(parsed) ? { items: parsed, received: [] } : parsed
  if (!Array.isArray(inbox?.items) || !inbox.items.every(valid) ||
    !Array.isArray(inbox.received) || !inbox.received.every((id: unknown) => typeof id === "string")) {
    throw Error("支付提醒缓存损坏")
  }
  return inbox
}

function writeInbox(key: string, inbox: Inbox) {
  const raw = JSON.stringify(inbox)
  localStorage.setItem(key, raw)
  if (localStorage.getItem(key) !== raw) throw Error("支付提醒未保存")
}

function ownsInbox(user: number) {
  return user > 0 && user === principalId() && sessionCurrent()
}

export function loadPendingPayments(user: number): PendingPayment[] {
  try {
    return ownsInbox(user) ? readInbox(storageKey(user)).items : []
  } catch {
    return []
  }
}

function persist(key: string, incoming: unknown[]) {
  const inbox = readInbox(key)
  const seen = new Set([...inbox.received, ...inbox.items.map(i => i.hash)])
  const hashes = new Set<string>()
  for (const item of incoming) {
    if (!valid(item)) continue
    if (!seen.has(item.hash)) {
      if (inbox.items.length >= MAX_PENDING_PAYMENTS) continue
      seen.add(item.hash)
      inbox.items.push(item)
    }
    hashes.add(item.hash)
  }
  if (hashes.size) {
    // 即使 ack 丢失后用户已忽略或记账，重放仍只需补确认。与原生去重窗口保持一致。
    inbox.received = [...inbox.received.filter(id => !hashes.has(id)), ...hashes].slice(-256)
    writeInbox(key, inbox)
  }
  return { items: inbox.items, hashes: [...hashes] }
}

export function appendPendingPayments(user: number, incoming: PendingPayment[]): PendingPayment[] {
  return ownsInbox(user) ? persist(storageKey(user), incoming).items : []
}

export function removePendingPayment(user: number, hash: string): PendingPayment[] {
  if (!ownsInbox(user)) return []
  try {
    const key = storageKey(user)
    const inbox = readInbox(key)
    inbox.items = inbox.items.filter(i => i.hash !== hash)
    writeInbox(key, inbox)
    return inbox.items
  } catch {
    return loadPendingPayments(user)
  }
}

export function listenPendingPayments(user: number, onChange: (items: PendingPayment[]) => void) {
  if (!android || !server() || !isPrimaryBook() || !ownsInbox(user)) return
  const version = sessionVersion()
  const scope = bookScope(server(), user)
  const key = storageKey(user)
  let active = true
  const current = () => active && version === sessionVersion() && ownsInbox(user) &&
    isPrimaryBook() && scope === bookScope(server(), user)
  let queue = Promise.resolve()
  const refresh = () => {
    queue = queue.then(async () => {
      if (!current()) return
      await bindPaymentScope(scope, current)
      if (!current()) return
      const batch = await ledgerPlugin.peekPendingNotifications({ scope })
      if (!current() || batch.scope !== scope || !Array.isArray(batch.items)) return
      const { items, hashes } = persist(key, batch.items)
      onChange(items)
      if (hashes.length && current()) await ledgerPlugin.ackPendingNotifications({ scope, hashes })
    }).catch(() => { /* 读取、落盘或确认失败都保留给下次激活重试 */ })
  }
  onChange(loadPendingPayments(user))
  refresh()
  const handle = App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) refresh()
  }).catch(() => undefined)
  return () => {
    active = false
    void handle.then(h => h?.remove()).catch(() => undefined)
  }
}
