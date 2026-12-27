import { invalidateDomainQueries, notify, useApiList } from "@/core"
import { currentBook } from "@/platform/bookSession"
import { api, hasLocalCore, server } from "@/platform/bridge"
import type { WebhookToken, WebhookTokenCreated } from "@/types/api"

export const WEBHOOK_TOKENS_PATH = "webhooks/tokens"
export const LOCAL_QUICK_ADD_URL = "skyledger://quick-add"

export function isLocalOnlyWebhookMode(): boolean {
  return hasLocalCore() && !server()
}

export function useWebhookTokens() {
  return useApiList<WebhookToken>(WEBHOOK_TOKENS_PATH)
}

export async function createWebhookToken(name: string, defaultAccountId: number) {
  const res = (await api(WEBHOOK_TOKENS_PATH, "POST", {
    name: name.trim(),
    default_account_id: defaultAccountId,
  })) as WebhookTokenCreated
  await invalidateDomainQueries("webhooks")
  return res
}

export async function patchWebhookToken(id: number, patch: { enabled?: boolean; name?: string; default_account_id?: number }) {
  const res = (await api(`${WEBHOOK_TOKENS_PATH}/${id}`, "PATCH", patch)) as WebhookToken
  await invalidateDomainQueries("webhooks")
  return res
}

export async function deleteWebhookToken(id: number) {
  await api(`${WEBHOOK_TOKENS_PATH}/${id}`, "DELETE")
  await invalidateDomainQueries("webhooks")
}

export function webhookEndpoint(): string {
  if (isLocalOnlyWebhookMode()) return ""
  const base = server() || (typeof window !== "undefined" ? window.location.origin : "https://your-ledger.example.com")
  return `${base.replace(/\/$/, "")}/api/v1/webhooks/quick-record`
}

export function webhookBookId() {
  const { id } = currentBook()
  return id === "main" ? undefined : id
}

function webhookRequest(token = "sky_wh_YOUR_TOKEN") {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  }
  const bookId = webhookBookId()
  if (bookId) headers["X-Book-ID"] = bookId
  return { url: webhookEndpoint(), method: "POST", headers, body: { text: "午饭麻辣烫28元" } }
}

export function buildCurlSnippet(token?: string): string {
  const { url, method, headers, body } = webhookRequest(token)
  return [
    `curl -X ${method} '${url}'`,
    ...Object.entries(headers).map(([key, value]) => `-H '${key}: ${value}'`),
    `-d '${JSON.stringify(body)}'`,
  ].join(" \\\n  ")
}

export function buildShortcutConfig(token?: string): string {
  return JSON.stringify(webhookRequest(token), null, 2)
}

export async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify(`已复制${label}`)
  } catch {
    notify("复制失败，请手动选中复制")
  }
}
