import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, Cloud, CloudOff, CloudUpload, Link2, RefreshCw, Unlink } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, Button, Field, Input, SegmentedControl, useConfirm } from "@/components/ui"
import { invalidateDomainQueries, notify } from "@/core"
import {
  formatSyncTime,
  getLocalSyncPresentation,
  LOCAL_SYNC_QUERY_KEY,
  runLocalSync,
  saveLocalSyncConfig,
  useLocalSyncStatus,
  type LocalSyncConflict,
  type LocalSyncState,
} from "./localSyncApi"

type BindMode = "pair" | "manual"

function StateIcon({ state }: { state: LocalSyncState }) {
  const props = { size: 13, strokeWidth: 1.75 }
  if (state === "syncing") return <RefreshCw {...props} className="animate-spin" />
  if (state === "pending") return <CloudUpload {...props} />
  if (state === "conflict") return <AlertTriangle {...props} />
  if (state === "error") return <CloudOff {...props} />
  return <Cloud {...props} />
}

export function LocalSyncCard() {
  const qc = useQueryClient()
  const ask = useConfirm()
  const { data: status } = useLocalSyncStatus()
  const [mode, setMode] = useState<BindMode>("pair")
  const [pairingLink, setPairingLink] = useState("")
  const [remoteUrl, setRemoteUrl] = useState("")
  const [token, setToken] = useState("")
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [conflicts, setConflicts] = useState<LocalSyncConflict[]>([])

  if (!status) return null
  const pres = getLocalSyncPresentation(status)

  async function handleBind(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    const payload = mode === "pair"
      ? { pairing_link: pairingLink.trim(), enabled: true }
      : { remote_url: remoteUrl.trim(), token: token.trim(), enabled: true }
    if (mode === "pair" && !payload.pairing_link) {
      notify("请先粘贴配对链接")
      return
    }
    if (mode === "manual" && (!payload.remote_url || !payload.token)) {
      notify("请填写云端服务器地址和访问令牌")
      return
    }
    setSaving(true)
    try {
      const next = await saveLocalSyncConfig(payload)
      qc.setQueryData(LOCAL_SYNC_QUERY_KEY, next)
      setPairingLink("")
      setRemoteUrl("")
      setToken("")
      setConflicts([])
      notify("已绑定云端同步")
    } catch (err) {
      notify(err instanceof Error ? err.message : "绑定失败，请检查配置")
    } finally {
      setSaving(false)
    }
  }

  async function handleRunSync() {
    if (syncing) return
    setSyncing(true)
    try {
      const res = await runLocalSync()
      qc.setQueryData(LOCAL_SYNC_QUERY_KEY, res.status)
      setConflicts(res.conflicts ?? [])
      if (res.pulled > 0) void invalidateDomainQueries("transactions")
      if (res.conflicts && res.conflicts.length > 0) {
        notify(`同步完成，另有 ${res.conflicts.length} 条冲突需查看`)
      } else {
        notify(`同步完成（上传 ${res.pushed} 条，拉取 ${res.pulled} 条）`)
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "同步失败，请稍后重试")
    } finally {
      setSyncing(false)
    }
  }

  async function handleDisconnect() {
    if (saving) return
    const ok = await ask({
      title: "断开云端同步？",
      description: "断开后本机账本仍会完整保留，不再与云端自动同步。之后可重新绑定。",
      confirmLabel: "确认断开",
      destructive: true,
    })
    if (!ok) return
    setSaving(true)
    try {
      const next = await saveLocalSyncConfig({ enabled: false, remote_url: "", token: "" })
      qc.setQueryData(LOCAL_SYNC_QUERY_KEY, next)
      setConflicts([])
      notify("已断开云端同步")
    } catch (err) {
      notify(err instanceof Error ? err.message : "断开同步失败")
    } finally {
      setSaving(false)
    }
  }

  return (
    <BentoCard
      title="本地与云端同步"
      action={
        <Badge tone={pres.tone}>
          <StateIcon state={status.state} />
          <span>{pres.label}</span>
        </Badge>
      }
    >
      {!status.configured ? (
        <form className="flex flex-col gap-3" onSubmit={handleBind}>
          <p className="m-0 text-[12.5px] leading-relaxed text-[var(--muted)]">
            绑定自建云端服务器后，本机 SQLite 账本可离线记账并增量同步至云端。
          </p>
          <SegmentedControl<BindMode>
            value={mode}
            items={{ pair: "配对链接", manual: "手动填写" }}
            onChange={setMode}
          />
          {mode === "pair" ? (
            <Field label="配对链接">
              <Input
                name="pairing_link"
                value={pairingLink}
                onChange={(e) => setPairingLink(e.target.value)}
                placeholder="skyledger://pair?server=...&code=..."
              />
            </Field>
          ) : (
            <div className="flex flex-col gap-2.5">
              <Field label="云端服务器地址">
                <Input
                  name="remote_url"
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="https://ledger.example.com"
                />
              </Field>
              <Field label="Bearer Token">
                <Input
                  name="token"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="粘贴云端访问令牌"
                />
              </Field>
            </div>
          )}
          <div className="flex justify-end pt-1">
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              <Link2 size={14} strokeWidth={1.75} />
              <span>一键绑定</span>
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/55 p-3 text-[12.5px]">
            <div className="col-span-2 min-w-0">
              <dt className="text-[11.5px] text-[var(--muted)]">远端地址</dt>
              <dd className="m-0 truncate font-medium text-[var(--ink)]">{status.remote_url || "—"}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] text-[var(--muted)]">最近同步</dt>
              <dd className="m-0 font-medium text-[var(--ink)] tabular-nums">{formatSyncTime(status.last_synced_at)}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] text-[var(--muted)]">待同步 / 冲突</dt>
              <dd className="m-0 font-medium text-[var(--ink)] tabular-nums">
                待同步 {status.pending_count} · 冲突 {status.conflict_count}
              </dd>
            </div>
          </dl>

          {status.last_error && (
            <p role="alert" className="m-0 rounded-[var(--radius-slot)] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
              {status.last_error}
            </p>
          )}

          {conflicts.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/50 p-2.5 text-[12px] text-[var(--danger)]">
              {conflicts.map((item, idx) => (
                <li key={`${item.transaction_id ?? "c"}-${idx}`}>{item.message}</li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" disabled={saving || syncing} onClick={() => void handleDisconnect()}>
              <Unlink size={14} strokeWidth={1.75} />
              <span>断开同步</span>
            </Button>
            <Button type="button" variant="secondary" size="sm" loading={syncing || status.state === "syncing"} disabled={saving} onClick={() => void handleRunSync()}>
              <RefreshCw size={14} strokeWidth={1.75} />
              <span>立即同步</span>
            </Button>
          </div>
        </div>
      )}
    </BentoCard>
  )
}
