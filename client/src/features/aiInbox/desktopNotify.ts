import { notify } from "@/core"
import type { ProactiveDigestItem } from "./types"

const ENABLED_KEY = "sky_desktop_notify_v1"
const SENT_PREFIX = "sky_desktop_notified_v1:"
const MAX_SENT_KEYS = 200

export function isDesktopNotifySupported(): boolean {
  return typeof window !== "undefined" && typeof Notification !== "undefined"
}

export function readDesktopNotifyEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === "1"
  } catch {
    return false
  }
}

function writeDesktopNotifyEnabled(enabled: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0")
  } catch {
    /* 私密浏览忽略持久化失败 */
  }
}

export async function toggleDesktopNotify(next: boolean): Promise<boolean> {
  if (!next) {
    writeDesktopNotifyEnabled(false)
    return false
  }
  if (!isDesktopNotifySupported()) {
    writeDesktopNotifyEnabled(false)
    notify("当前浏览器不支持系统通知")
    return false
  }
  if (Notification.permission === "granted") {
    writeDesktopNotifyEnabled(true)
    notify("已开启系统提醒")
    return true
  }
  if (Notification.permission === "denied") {
    writeDesktopNotifyEnabled(false)
    notify("系统通知权限已被拒绝，请在浏览器设置中开启")
    return false
  }
  try {
    const permission = await Notification.requestPermission()
    if (permission === "granted") {
      writeDesktopNotifyEnabled(true)
      notify("已开启系统提醒")
      return true
    }
  } catch {
    /* 权限请求异常时保持关闭 */
  }
  writeDesktopNotifyEnabled(false)
  notify("未授予系统通知权限")
  return false
}

function readSentKeys(scope: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SENT_PREFIX + scope) || "[]")
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

function writeSentKeys(scope: string, keys: string[]) {
  try {
    localStorage.setItem(SENT_PREFIX + scope, JSON.stringify(keys.slice(-MAX_SENT_KEYS)))
  } catch {
    /* 私密浏览忽略持久化失败 */
  }
}

export function isHighPriorityDigestItem(item: ProactiveDigestItem): boolean {
  return item.kind === "over_budget" || item.kind === "expiring"
}

export function dispatchHighPriorityNotifications(
  scope: string,
  items: ProactiveDigestItem[],
  hidden: boolean,
): number {
  if (!readDesktopNotifyEnabled() || !isDesktopNotifySupported() || Notification.permission !== "granted") {
    return 0
  }
  const sent = readSentKeys(scope)
  const seen = new Set(sent)
  let dispatched = 0
  for (const item of items) {
    if (!isHighPriorityDigestItem(item) || seen.has(item.key)) continue
    try {
      new Notification(item.title, {
        body: hidden ? "您有一条新的高优账本提醒" : item.sub,
        tag: item.key,
      })
      seen.add(item.key)
      sent.push(item.key)
      dispatched += 1
    } catch {
      /* 忽略环境受限导致的系统通知构造失败 */
    }
  }
  if (dispatched > 0) writeSentKeys(scope, sent)
  return dispatched
}
