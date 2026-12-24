import { useSyncExternalStore } from "react"
import { client, invalidateDomainQueries, makeIdempotencyKey, notify, todayISO } from "@/core"
import { compressReceiptImage } from "@/lib/receiptImage"
import { bookScope, isBookMember, principalId, server, sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { api, isOffline } from "@/platform/bridge"
import { saveTransactionOfflineAware } from "@/platform/syncQueue"
import { quickEntryDraftSchema, type AccountsResponse, type QuickEntryDraft, type TransactionsResponse } from "@/types/api"
import type { AiInboxSnapshot, AiQueueItem, AiRiskTag } from "./types"

const stores = new Map<string, Store>()
const listeners = new Set<() => void>()
const saving = new Set<string>()
const keyFor = (user: number) => "sky_ai_inbox_v1:" + bookScope(server(), user)
type Store = { key: string; user: number; version: number; snapshot: AiInboxSnapshot }
const active = (s: Store) => sessionCurrent() && sessionVersion() === s.version && s.key === keyFor(s.user)
  && !isBookMember() && (!principalId() || principalId() === s.user) && s.user > 0

function snapshot(items: AiQueueItem[]): AiInboxSnapshot {
  const ready = items.filter(i => i.status === "ready")
  return {
    items, readyCount: ready.length, cleanReadyIds: ready.filter(i => !i.risks.length).map(i => i.id),
    runningCount: items.filter(i => i.status === "queued" || i.status === "running").length,
    failedCount: items.filter(i => i.status === "failed").length,
  }
}
const empty = snapshot([])

function restore(key: string): AiQueueItem[] {
  try {
    const rows: AiQueueItem[] = JSON.parse(localStorage.getItem(key) || "[]")
    return rows.slice(0, 25).filter(i => typeof i?.id === "string" && typeof i.text === "string").map((i): AiQueueItem => {
      const thumb = i.thumbDataUrl
      const thumbDataUrl = thumb && thumb.length <= 14336 && thumb.startsWith("data:image/jpeg;base64,") ? thumb : undefined
      const base = { id: i.id, text: i.text, thumbDataUrl }
      const parsed = quickEntryDraftSchema.safeParse(i.draft)
      if (i.status === "ready" && parsed.success && Array.isArray(i.risks)) {
        return { ...base, status: "ready", draft: parsed.data, risks: i.risks }
      }
      const message = i.status === "failed" && typeof i.message === "string" ? i.message : "页面已刷新，请重新选择图片"
      return { ...base, status: "failed", risks: [], message }
    })
  } catch { return [] }
}

function store(user: number): Store {
  const key = keyFor(user)
  const previous = stores.get(key)
  if (previous && active(previous)) return previous
  if (previous) stores.delete(key)
  const s = { key, user, version: sessionVersion(), snapshot: empty }
  if (active(s)) {
    s.snapshot = snapshot(restore(key))
    stores.set(key, s)
  }
  return s
}

function publish(s: Store, items: AiQueueItem[]) {
  if (!active(s)) return
  s.snapshot = snapshot(items)
  try { localStorage.setItem(s.key, JSON.stringify(items)) } catch { notify("无法持久保存收件箱，请在本页处理") }
  listeners.forEach(fn => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useAiInbox(user: number) {
  return useSyncExternalStore(subscribe, () => store(user).snapshot, () => empty)
}

function accounts() {
  return client.getQueryData<AccountsResponse>(["accounts"])?.items?.filter(a => !a.is_archived)
}

function detectRisks(draft: QuickEntryDraft, local: boolean) {
  const risks: AiRiskTag[] = []
  const duplicate = client.getQueryCache().getAll().some(({ queryKey, state }) => {
    if (!String(queryKey[0]).startsWith("transactions?")) return false
    const rows = (state.data as TransactionsResponse | undefined)?.items
    return rows?.some(tx => !("deleted_at" in tx && tx.deleted_at) && !("is_deleted" in tx && tx.is_deleted)
      && tx.amount_cents === draft.amount_cents && Math.abs(Date.parse(tx.occurred_on) - Date.parse(draft.occurred_on)) <= 86400000)
  })
  if (duplicate) risks.push("duplicate")
  if (draft.amount_cents >= 50000) risks.push("large")
  if (!draft.suggested_account_id && (accounts()?.length ?? 0) > 1) risks.push("account_missing")
  if (local) risks.push("local_fallback")
  if (draft.type === "transfer") risks.push("transfer")
  return risks
}

async function thumbnail(url: string) {
  if (typeof Image === "undefined" || !Image.prototype.decode) return
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement("canvas")
    const scale = Math.min(1, 128 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL("image/jpeg", 0.6)
    if (data.length <= 14336) return data
  } catch { return undefined }
}

async function recognize(s: Store, item: AiQueueItem, file?: File) {
  const current = () => active(s) && s.snapshot.items.some(i => i.id === item.id)
  const patch = (change: Partial<AiQueueItem>) => publish(s, s.snapshot.items.map(i => i.id === item.id ? { ...i, ...change } : i))
  if (!current()) return
  patch({ status: "running" })
  try {
    const body: Record<string, string> = { text: item.text }
    if (file) {
      const image = await compressReceiptImage(file)
      if (!current()) return
      body.image_base64 = image.image_base64
      body.mime_type = image.mime_type
      const thumbDataUrl = await thumbnail(image.previewUrl)
      if (!current()) return
      patch({ thumbDataUrl })
    }
    if (!current()) return
    const result = await api("ai/quick-entry", "POST", body) as { draft?: unknown; source?: string; message?: string }
    if (!current()) return
    const parsed = quickEntryDraftSchema.safeParse(result.draft)
    if (!parsed.success) throw Error(result.message || "未识别到有效金额，请补充文字或换图")
    patch({ status: "ready", draft: parsed.data, risks: detectRisks(parsed.data, result.source === "local") })
  } catch (error) {
    if (current()) patch({ status: "failed", message: error instanceof Error ? error.message : "识别失败" })
  }
}

// 文件仅由串行任务闭包持有。条目 ID 同时作为重试和刷新后入账的幂等键。
let worker = Promise.resolve()
function enqueue(user: number, files: (File | undefined)[], text: string) {
  const s = store(user)
  if (!active(s) || !files.length) return false
  if (files.length + s.snapshot.items.length > 25) {
    notify("收件箱最多保留 25 项，请先处理已有项目或减少选图数量")
    return false
  }
  const rows: AiQueueItem[] = files.map(() => ({ id: makeIdempotencyKey(), status: "queued", text: text.trim(), risks: [] }))
  publish(s, [...rows, ...s.snapshot.items])
  notify(`已加入后台识别队列（${rows.length} 项），可继续其他操作`)
  rows.forEach((row, index) => {
    const file = files[index]
    worker = worker.then(() => recognize(s, row, file))
  })
  return true
}

export function enqueueAiReceipts(user: number, files: FileList | File[], hintText = "") {
  return enqueue(user, Array.from(files), hintText)
}

export function enqueueAiText(user: number, text: string) {
  return !!text.trim() && enqueue(user, [undefined], text)
}

export function removeAiInboxItem(user: number, id: string) {
  const s = store(user)
  if (!saving.has(id)) publish(s, s.snapshot.items.filter(i => i.id !== id))
}

export function clearFailedAiInboxItems(user: number) {
  const s = store(user)
  publish(s, s.snapshot.items.filter(i => i.status !== "failed"))
}

export async function commitAiInboxItem(user: number, id: string, cleanOnly = false) {
  const s = store(user)
  const item = s.snapshot.items.find(i => i.id === id)
  const draft = item?.draft
  if (!draft || item.status !== "ready" || saving.has(id)) return
  if (draft.type === "transfer") throw Error("请通过微调确认转入账户")
  saving.add(id)
  try {
    if (!accounts()) {
      await client.fetchQuery({
        queryKey: ["accounts"],
        queryFn: () => {
          if (!active(s)) throw Error("账本已切换，请刷新页面")
          return api("accounts") as Promise<AccountsResponse>
        },
      })
    }
    if (!active(s) || !s.snapshot.items.includes(item)) return
    const available = accounts() || []
    const account = available.find(a => a.id === draft.suggested_account_id)
      ?? available.find(a => a.type !== "credit" && a.type !== "loan") ?? available[0]
    if (!account) throw Error("没有可用账户，请先添加账户")
    if (cleanOnly) {
      const risks = detectRisks(draft, item.risks.includes("local_fallback"))
      if (risks.length) {
        publish(s, s.snapshot.items.map(i => i === item ? { ...i, risks } : i))
        return
      }
    }
    const body = {
      type: draft.type, amount_cents: draft.amount_cents, account_id: account.id, category_id: draft.suggested_category_id,
      use_category_rules: true, tags: draft.suggested_tags ?? [], occurred_on: draft.occurred_on || todayISO(),
      remark: draft.remark || item.text,
    }
    const result = await saveTransactionOfflineAware({ user, clientKey: id, body, meta: { account_name: account.name } })
    if (!active(s)) return
    publish(s, s.snapshot.items.filter(i => i.id !== id))
    if (typeof result !== "string" && !isOffline()) {
      void invalidateDomainQueries("transactions").catch(() => { if (active(s)) notify("已入账，刷新明细失败") })
    }
    notify(typeof result === "string" ? "已入账 · 待同步" : "已入账 · " + account.name)
  } catch (error) {
    if (active(s)) throw error
  } finally { saving.delete(id) }
}

export async function commitAllCleanAiInboxItems(user: number) {
  const s = store(user)
  for (const id of s.snapshot.cleanReadyIds) {
    if (!active(s)) return
    await commitAiInboxItem(user, id, true)
  }
}
