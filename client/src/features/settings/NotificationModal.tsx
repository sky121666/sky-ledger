import { useState, type FormEvent } from "react"
import { save } from "@/core"
import type { NotificationChannel, NotificationChannelType, NotificationEvent } from "@/types/api"
import { Button, Field, Input, ResponsiveModal, SegmentedControl, Switch } from "@/components/ui"
import { cn } from "@/lib/utils"
import { useDeleteEntry } from "./api"
import {
  BRIDGE_ITEMS,
  CHANNEL_META,
  EVENT_ITEMS,
  HOUR_OPTIONS,
  NOTIFY_CHANNELS_PATH,
  SMTP_PRESETS,
} from "./notificationConfig"

const WECOM_MODES = { webhook: "群机器人", app: "自建应用" }
const WECHAT_MODES = { official: "官方服务号/测试号", bridge: "订阅号推送桥接" }
const ALL_EVENTS: NotificationEvent[] = ["budget_alert", "inventory_expiry", "liability_due", "daily_summary"]

function initConfig(type: NotificationChannelType, existing?: Record<string, unknown>): Record<string, unknown> {
  if (existing && Object.keys(existing).length) return { ...existing }
  if (type === "wecom") return { mode: "webhook", mention_all: false }
  if (type === "email") return { smtp_port: 465, use_tls: true }
  if (type === "wechat_mp") return { mode: "official", bridge_provider: "pushplus" }
  return {}
}

export function NotificationModal({
  initialType,
  editing,
  close,
}: {
  initialType: NotificationChannelType
  editing?: NotificationChannel
  close: () => void
}) {
  const type = editing?.type ?? initialType
  const [name, setName] = useState(editing?.name ?? CHANNEL_META[type].label)
  const [events, setEvents] = useState<NotificationEvent[]>(editing?.events ?? ALL_EVENTS)
  const [hour, setHour] = useState<number>(editing?.schedule_hour ?? 9)
  const [cfg, setCfg] = useState<Record<string, unknown>>(() => initConfig(type, editing?.config))
  const [saving, setSaving] = useState(false)
  const remove = useDeleteEntry()

  const str = (k: string) => (typeof cfg[k] === "string" || typeof cfg[k] === "number" ? String(cfg[k]) : "")
  const setField = (k: string, v: unknown) => setCfg((prev) => ({ ...prev, [k]: v }))
  const secretPh = (fallback: string) => (editing?.has_secret ? "留空保留原密钥" : fallback)
  const wecomMode = str("mode") === "app" ? "app" : "webhook"
  const mpMode = str("mode") === "bridge" ? "bridge" : "official"
  const bridge = str("bridge_provider") || "pushplus"

  function toggleEvent(ev: NotificationEvent) {
    setEvents((prev) => (prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev]))
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    const target = editing ? `${NOTIFY_CHANNELS_PATH}/${editing.id}` : NOTIFY_CHANNELS_PATH
    const body = { type, name: name.trim(), enabled: editing?.enabled ?? true, events, schedule_hour: hour, config: cfg }
    void save(target, body, editing ? "PUT" : "POST", close).finally(() => setSaving(false))
  }

  return (
    <ResponsiveModal title={`${editing ? "编辑" : "绑定"}${CHANNEL_META[type].label}`} onClose={close}>
      <form className="grid gap-3" onSubmit={submit}>
        <Field label="通道名称">
          <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="如：家庭通知群" />
        </Field>

        {type === "wecom" && (
          <>
            <SegmentedControl value={wecomMode} items={WECOM_MODES} onChange={(v) => setField("mode", v)} />
            {wecomMode === "webhook" ? (
              <>
                <Field label="Webhook 地址">
                  <Input
                    type="url"
                    required={!editing?.has_secret}
                    value={str("webhook_url")}
                    onChange={(e) => setField("webhook_url", e.target.value)}
                    placeholder={secretPh("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...")}
                  />
                </Field>
                <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
                  <span>发送时 @所有人</span>
                  <Switch checked={Boolean(cfg.mention_all)} onCheckedChange={(v) => setField("mention_all", v)} />
                </label>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
                <Field label="企业 CorpID"><Input required value={str("corp_id")} onChange={(e) => setField("corp_id", e.target.value)} /></Field>
                <Field label="应用 AgentID"><Input required value={str("agent_id")} onChange={(e) => setField("agent_id", e.target.value)} /></Field>
                <Field label="应用 Secret"><Input type="password" required={!editing?.has_secret} value={str("corp_secret")} onChange={(e) => setField("corp_secret", e.target.value)} placeholder={secretPh("必填")} /></Field>
                <Field label="接收成员"><Input value={str("to_user")} onChange={(e) => setField("to_user", e.target.value)} placeholder="@all" /></Field>
              </div>
            )}
          </>
        )}

        {type === "dingtalk" && (
          <>
            <Field label="Webhook 地址">
              <Input type="url" required={!editing?.has_secret} value={str("webhook_url")} onChange={(e) => setField("webhook_url", e.target.value)} placeholder={secretPh("https://oapi.dingtalk.com/robot/send?access_token=...")} />
            </Field>
            <Field label="加签密钥（可选）">
              <Input type="password" value={str("secret")} onChange={(e) => setField("secret", e.target.value)} placeholder={secretPh("SEC...")} />
            </Field>
          </>
        )}

        {type === "email" && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {SMTP_PRESETS.map((p) => (
                <Button key={p.label} variant="soft" size="sm" onClick={() => setCfg((prev) => ({ ...prev, smtp_host: p.host, smtp_port: p.port, use_tls: p.use_tls }))}>
                  {p.label}
                </Button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
              <Field label="SMTP 主机" className="col-span-2 max-sm:col-span-1"><Input required value={str("smtp_host")} onChange={(e) => setField("smtp_host", e.target.value)} placeholder="smtp.qq.com" /></Field>
              <Field label="端口"><Input type="number" required value={str("smtp_port")} onChange={(e) => setField("smtp_port", Number(e.target.value))} placeholder="465" /></Field>
            </div>
            <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
              <Field label="发件账号"><Input required value={str("username")} onChange={(e) => setField("username", e.target.value)} placeholder="you@qq.com" /></Field>
              <Field label="授权码 / 密码"><Input type="password" required={!editing?.has_secret} value={str("password")} onChange={(e) => setField("password", e.target.value)} placeholder={secretPh("SMTP 授权码")} /></Field>
              <Field label="收件邮箱" className="col-span-2 max-sm:col-span-1"><Input required value={str("to_addrs")} onChange={(e) => setField("to_addrs", e.target.value)} placeholder="多个邮箱用逗号分隔" /></Field>
            </div>
            <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
              <span>使用 SSL/TLS 直连（465 端口开启）</span>
              <Switch checked={Boolean(cfg.use_tls)} onCheckedChange={(v) => setField("use_tls", v)} />
            </label>
          </>
        )}

        {type === "wechat_mp" && (
          <>
            <SegmentedControl value={mpMode} items={WECHAT_MODES} onChange={(v) => setField("mode", v)} />
            {mpMode === "official" ? (
              <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
                <Field label="AppID"><Input required value={str("app_id")} onChange={(e) => setField("app_id", e.target.value)} /></Field>
                <Field label="AppSecret"><Input type="password" required={!editing?.has_secret} value={str("app_secret")} onChange={(e) => setField("app_secret", e.target.value)} placeholder={secretPh("必填")} /></Field>
                <Field label="模板 ID"><Input required value={str("template_id")} onChange={(e) => setField("template_id", e.target.value)} /></Field>
                <Field label="接收者 OpenID"><Input required value={str("open_id")} onChange={(e) => setField("open_id", e.target.value)} /></Field>
                <Field label="点击跳转链接（可选）" className="col-span-2 max-sm:col-span-1"><Input type="url" value={str("jump_url")} onChange={(e) => setField("jump_url", e.target.value)} placeholder="https://..." /></Field>
              </div>
            ) : (
              <>
                <SegmentedControl value={bridge} items={BRIDGE_ITEMS} onChange={(v) => setField("bridge_provider", v)} />
                <Field label="推送 Token / SendKey">
                  <Input type="password" required={!editing?.has_secret} value={str("push_token")} onChange={(e) => setField("push_token", e.target.value)} placeholder={secretPh("填写平台 Token")} />
                </Field>
                {bridge === "wxpusher" && (
                  <Field label="WxPusher UID">
                    <Input required value={str("uid")} onChange={(e) => setField("uid", e.target.value)} placeholder="UID_xxx，多个用逗号分隔" />
                  </Field>
                )}
              </>
            )}
          </>
        )}

        <div className="grid gap-1.5 pt-1">
          <span className="text-[12px] font-medium text-[var(--muted)]">提醒事件</span>
          <div className="flex flex-wrap gap-1.5">
            {EVENT_ITEMS.map(({ id, label }) => {
              const active = events.includes(id)
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleEvent(id)}
                  className={cn(
                    "cursor-pointer rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                    active
                      ? "border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "border-[var(--edge)] bg-[var(--slot)]/60 text-[var(--muted)] hover:text-[var(--ink)]",
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        <Field label="每日自动推送时间">
          <select
            value={hour}
            onChange={(e) => setHour(Number(e.target.value))}
            className="h-10 w-full rounded-xl border border-[var(--edge-strong)] bg-[var(--slot)] px-3 text-[13.5px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          >
            {HOUR_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </Field>

        <div className="mt-1 flex items-center justify-between gap-2 pt-1">
          <div>
            {editing && (
              <Button variant="danger" size="sm" disabled={saving} onClick={() => remove(`${NOTIFY_CHANNELS_PATH}/${editing.id}`, editing.name, close)}>
                删除
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="soft" onClick={close}>取消</Button>
            <Button variant="primary" type="submit" loading={saving}>保存</Button>
          </div>
        </div>
      </form>
    </ResponsiveModal>
  )
}
