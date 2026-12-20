import { useState, type FormEvent } from "react"
import { save } from "@/core"
import type { NotificationChannel, NotificationChannelType, NotificationEvent } from "@/types/api"
import { Button, Field, Input, ResponsiveModal } from "@/components/ui"
import { cn } from "@/lib/utils"
import { useDeleteEntry } from "./api"
import { NotificationChannelFields } from "./NotificationChannelFields"
import { NotificationAdvancedSection } from "./NotificationAdvancedSection"
import { CHANNEL_META, EVENT_ITEMS, HOUR_OPTIONS, NOTIFY_CHANNELS_PATH } from "./notificationConfig"
import { NotificationWebhookFields } from "./NotificationWebhookFields"

const ALL_EVENTS: NotificationEvent[] = ["budget_alert", "inventory_expiry", "liability_due", "daily_summary"]

function initConfig(type: NotificationChannelType, existing?: Record<string, unknown>): Record<string, unknown> {
  if (existing && Object.keys(existing).length) return { ...existing }
  if (type === "wecom") return { mode: "webhook", mention_all: false }
  if (type === "email") return { smtp_port: 465, use_tls: true }
  if (type === "wechat_mp") return { mode: "official", bridge_provider: "pushplus" }
  if (type === "bark") return { server_url: "https://api.day.app", group: "sky账本", level: "active" }
  if (type === "webhook") return { method: "POST", block_private_ip: false }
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

        {type === "webhook" ? (
          <NotificationWebhookFields
            str={str}
            cfg={cfg}
            hasSecret={editing?.has_secret}
            setField={setField}
            secretPh={secretPh}
          />
        ) : (
          <NotificationChannelFields
            type={type}
            cfg={cfg}
            str={str}
            hasSecret={editing?.has_secret}
            setField={setField}
            setCfg={setCfg}
            secretPh={secretPh}
          />
        )}

        <NotificationAdvancedSection title="提醒规则" hint={`${events.length} 个事件 · ${hour < 0 ? "仅手动" : `每日 ${String(hour).padStart(2, "0")}:00`}`}>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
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
          </div>
        </NotificationAdvancedSection>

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
