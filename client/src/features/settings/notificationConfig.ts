import { Bell, BellRing, Mail, MessageSquare, Send, Smartphone, Webhook } from "lucide-react"
import { useApiList, useApiQuery } from "@/core"
import { api } from "@/platform/bridge"
import type {
  NotificationChannel,
  NotificationChannelType,
  NotificationDispatchResult,
  NotificationEvent,
  NotificationLog,
  ListResponse,
} from "@/types/api"

export const CHANNEL_META: Record<
  NotificationChannelType,
  { label: string; short: string; desc: string; tint: string; Icon: typeof Mail }
> = {
  webhook: {
    label: "通用 Webhook",
    short: "Webhook",
    desc: "自定义 URL / 请求头 / JSON 模板",
    tint: "#4f46e5",
    Icon: Webhook,
  },
  bark: {
    label: "Bark 推送",
    short: "Bark",
    desc: "iOS 原生 APNs 极速提醒",
    tint: "#e11d48",
    Icon: Smartphone,
  },
  feishu: {
    label: "飞书机器人",
    short: "飞书",
    desc: "群机器人 + 签名校验",
    tint: "#0ea5e9",
    Icon: BellRing,
  },
  wecom: {
    label: "企业微信",
    short: "企微",
    desc: "群机器人 / 自建应用",
    tint: "#0284c7",
    Icon: MessageSquare,
  },
  dingtalk: {
    label: "钉钉通知",
    short: "钉钉",
    desc: "群机器人 + 加签校验",
    tint: "#2563eb",
    Icon: Send,
  },
  email: {
    label: "邮箱通知",
    short: "邮箱",
    desc: "SMTP SSL / STARTTLS",
    tint: "#7c3aed",
    Icon: Mail,
  },
  wechat_mp: {
    label: "微信公众号 / 订阅号",
    short: "微信",
    desc: "模板消息 / 订阅号桥接",
    tint: "#059669",
    Icon: Bell,
  },
  telegram: {
    label: "Telegram 机器人",
    short: "Telegram",
    desc: "Bot API / 支持自定义反代",
    tint: "#0088cc",
    Icon: Send,
  },
}

export const CHANNEL_ORDER: NotificationChannelType[] = [
  "webhook",
  "bark",
  "feishu",
  "wecom",
  "dingtalk",
  "email",
  "wechat_mp",
  "telegram",
]

export const EVENT_ITEMS: Array<{ id: NotificationEvent; label: string }> = [
  { id: "budget_alert", label: "预算预警" },
  { id: "inventory_expiry", label: "临期药品" },
  { id: "liability_due", label: "到期还款" },
  { id: "daily_summary", label: "每日汇总" },
]

export const EVENT_LABELS = Object.fromEntries(EVENT_ITEMS.map((e) => [e.id, e.label])) as Record<
  NotificationEvent,
  string
>

export const SMTP_PRESETS = [
  { label: "QQ 邮箱", host: "smtp.qq.com", port: 465, use_tls: true },
  { label: "163 邮箱", host: "smtp.163.com", port: 465, use_tls: true },
  { label: "Gmail", host: "smtp.gmail.com", port: 587, use_tls: false },
  { label: "阿里企业邮", host: "smtp.qiye.aliyun.com", port: 465, use_tls: true },
]

export const BRIDGE_ITEMS: Record<string, string> = {
  wxpusher: "WxPusher",
  pushplus: "PushPlus",
  serverchan: "Server酱",
}

export const HOUR_OPTIONS: Array<{ value: number; label: string }> = [
  { value: -1, label: "仅手动 / 关闭自动" },
  ...Array.from({ length: 15 }, (_, idx) => {
    const hour = idx + 8
    return { value: hour, label: `每日 ${String(hour).padStart(2, "0")}:00` }
  }),
]

export const NOTIFY_CHANNELS_PATH = "notifications/channels"
export const NOTIFY_LOGS_PATH = "notifications/logs"

export function useNotificationChannels() {
  return useApiList<NotificationChannel>(NOTIFY_CHANNELS_PATH)
}

export function useNotificationLogs(status: "" | NotificationLog["status"] = "", limit = 100) {
  const path = `${NOTIFY_LOGS_PATH}?limit=${limit}${status ? "&status=" + status : ""}`
  return useApiQuery<ListResponse<NotificationLog>>(path)
}

export function testNotificationChannel(id: number) {
  return api(`${NOTIFY_CHANNELS_PATH}/${id}/test`, "POST", {}) as Promise<{
    ok: boolean
    latency_ms: number
    message: string
  }>
}

export function dispatchNotifications() {
  return api("notifications/dispatch", "POST", {}) as Promise<NotificationDispatchResult>
}
