import { useState, type CSSProperties } from "react"
import { Pencil, SendHorizontal } from "lucide-react"
import { invalidateDomainQueries, notify, save } from "@/core"
import type { NotificationChannel, NotificationChannelType } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, Switch } from "@/components/ui"
import {
  CHANNEL_META,
  CHANNEL_ORDER,
  dispatchNotifications,
  EVENT_LABELS,
  NOTIFY_CHANNELS_PATH,
  testNotificationChannel,
  useNotificationChannels,
  useNotificationLogs,
} from "./notificationConfig"
import { NotificationModal } from "./NotificationModal"

function TestButton({ id }: { id: number }) {
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ ok: boolean; latency_ms: number }>()

  async function runTest() {
    setBusy(true)
    setRes(undefined)
    try {
      const out = await testNotificationChannel(id)
      setRes(out)
      notify(out.ok ? `已送达 · ${out.latency_ms} ms` : `失败：${out.message}`)
      await invalidateDomainQueries("notifications")
    } catch (e) {
      notify(e instanceof Error ? e.message : "测试失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="soft" loading={busy} onClick={() => void runTest()}>
        测试
      </Button>
      {res && (
        <Badge tone={res.ok ? "accent" : "danger"} className="tabular-nums">
          {res.ok ? `${res.latency_ms} ms` : "失败"}
        </Badge>
      )}
    </div>
  )
}

export function NotificationCenterCard() {
  const channels = useNotificationChannels()
  const logs = useNotificationLogs()
  const [modal, setModal] = useState<{ type: NotificationChannelType; editing?: NotificationChannel }>()
  const [dispatching, setDispatching] = useState(false)

  async function handleDispatch() {
    setDispatching(true)
    try {
      const out = await dispatchNotifications()
      notify(`已推送 ${out.sent} 条${out.failed ? `，失败 ${out.failed} 条` : ""}${out.skipped ? `，跳过 ${out.skipped} 条` : ""}`)
      await invalidateDomainQueries("notifications")
    } catch (e) {
      notify(e instanceof Error ? e.message : "推送失败")
    } finally {
      setDispatching(false)
    }
  }

  return (
    <>
      <BentoCard
        title="绑定通知渠道"
        action={
          <Button size="sm" variant="secondary" loading={dispatching} disabled={channels.length === 0} onClick={() => void handleDispatch()}>
            <SendHorizontal size={13.5} />
            <span>立即推送提醒</span>
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
          {CHANNEL_ORDER.map((type) => {
            const meta = CHANNEL_META[type]
            const count = channels.filter((c) => c.type === type).length
            return (
              <button
                key={type}
                type="button"
                onClick={() => setModal({ type })}
                className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/55 p-3.5 text-left transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]"
              >
                <span
                  style={{ "--icon-tint": meta.tint } as CSSProperties}
                  className="entity-icon grid h-10 w-10 shrink-0 place-items-center rounded-[12px]"
                >
                  <meta.Icon size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{meta.label}</span>
                    {count > 0 && <Badge tone="accent">{count}</Badge>}
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]">{meta.desc}</div>
                </div>
              </button>
            )
          })}
        </div>
      </BentoCard>

      <BentoCard title="已绑定通道">
        {channels.length === 0 ? (
          <EmptyState
            kind="first-use"
            size="card"
            title="尚未绑定任何通知渠道"
            description="点击上方卡片绑定自定义 Webhook、Bark、飞书、企微、钉钉、邮箱或微信"
          />
        ) : (
          <div className="flex flex-col">
            {channels.map((ch) => {
              const meta = CHANNEL_META[ch.type]
              const sub = [
                ch.events.map((e) => EVENT_LABELS[e] || e).join(" / "),
                ch.schedule_hour >= 0 ? `每日 ${String(ch.schedule_hour).padStart(2, "0")}:00` : "仅手动",
                ch.secret_preview,
              ].filter(Boolean).join(" · ")
              return (
                <CleanRow
                  key={ch.id}
                  icon={
                    <span style={{ "--icon-tint": meta.tint } as CSSProperties} className="entity-icon grid h-9 w-9 place-items-center rounded-[11px]">
                      <meta.Icon size={16} />
                    </span>
                  }
                  title={
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate">{ch.name}</span>
                      <Badge tone="neutral">{meta.short}</Badge>
                      {ch.last_status === "sent" && <Badge tone="accent">已送达</Badge>}
                      {ch.last_status === "failed" && <Badge tone="danger">异常</Badge>}
                    </span>
                  }
                  sub={sub}
                >
                  <Switch
                    aria-label={`启用${ch.name}`}
                    checked={ch.enabled}
                    onCheckedChange={(enabled) => void save(`${NOTIFY_CHANNELS_PATH}/${ch.id}`, { name: ch.name, enabled }, "PUT")}
                  />
                  <TestButton id={ch.id} />
                  <Button variant="icon" size="icon-sm" aria-label={`编辑${ch.name}`} onClick={() => setModal({ type: ch.type, editing: ch })}>
                    <Pencil size={15} />
                  </Button>
                </CleanRow>
              )
            })}
          </div>
        )}
      </BentoCard>

      <BentoCard title="推送记录">
        {logs.length === 0 ? (
          <p className="m-0 py-4 text-center text-[13px] text-[var(--muted)]">暂无推送记录</p>
        ) : (
          <div className="flex flex-col">
            {logs.slice(0, 10).map((log) => (
              <CleanRow
                key={log.id}
                title={
                  <span className="flex items-center gap-2">
                    <span className="truncate">{log.title}</span>
                    <Badge tone={log.status === "sent" ? "accent" : "danger"}>{log.status === "sent" ? "已送达" : "失败"}</Badge>
                  </span>
                }
                sub={[log.channel_name, log.created_at.slice(0, 16).replace("T", " "), `${log.latency_ms} ms`, log.error].filter(Boolean).join(" · ")}
              />
            ))}
          </div>
        )}
      </BentoCard>

      {modal && <NotificationModal initialType={modal.type} editing={modal.editing} close={() => setModal(undefined)} />}
    </>
  )
}
