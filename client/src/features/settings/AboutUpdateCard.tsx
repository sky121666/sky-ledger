import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, RotateCcw } from "lucide-react"
import { BentoCard, CleanRow } from "@/components/bento"
import { UpdateAvailableDialog } from "@/components/blocks"
import { Badge, Button, SegmentedControl } from "@/components/ui"
import { api, hasLocalCore, server } from "@/platform/bridge"
import { mygoPlatform, onDesktopUpdateProgress, type DesktopUpdateProgress } from "@/platform/desktopBridge"
import { getPlatformKind } from "@/platform/platformBridge"
import { formatVersionTag, useUpdateStatus } from "@/platform/updateChecker"
import { APP_VERSION, isVersionMismatch } from "@/platform/version"
import type { AuthStatus, UpdateChannel } from "@/types/api"

type HealthInfo = { version?: string; schema_version?: number }

const PLATFORM_LABELS: Record<string, string> = {
  darwin: "macOS", windows: "Windows", linux: "Linux", ios: "iOS", android: "Android", desktop: "Desktop",
}
const platformLabel = () => PLATFORM_LABELS[mygoPlatform() || getPlatformKind()] ?? "Web"

function upgradeHint(): string {
  const kind = getPlatformKind()
  if (kind === "desktop") return "支持应用内自动更新，或前往发布页下载最新 macOS (DMG) / Windows (EXE) 安装包。"
  if (kind === "ios" || kind === "android") return "可通过更新详情下载安装最新 APK 或前往更新。"
  return "Docker 部署可执行 docker compose pull && docker compose up -d，或替换最新二进制后重启服务。"
}

function CheckBadge({ ok, yes, no }: { ok?: boolean; yes: string; no: string }) {
  if (typeof ok !== "boolean") return <Badge tone="neutral">未知</Badge>
  return <Badge tone={ok ? "accent" : "warn"}>{ok ? yes : no}</Badge>
}

export function AboutUpdateCard() {
  const { data: status } = useQuery<AuthStatus>({
    queryKey: ["status"],
    queryFn: () => api("auth/status") as Promise<AuthStatus>,
  })
  const needHealth = !status?.version || status?.schema_version === undefined
  const { data: health } = useQuery<HealthInfo>({
    queryKey: ["health"],
    queryFn: () => api("health") as Promise<HealthInfo>,
    enabled: needHealth,
    retry: false,
  })

  const {
    data: updateInfo,
    channel,
    skippedVersion,
    isChecking,
    error: updateError,
    setChannel,
    skipVersion,
    clearSkipped,
    checkNow,
  } = useUpdateStatus({ authenticated: status?.authenticated })

  const [dialogOpen, setDialogOpen] = useState(false)
  const [progress, setProgress] = useState<DesktopUpdateProgress | null>(null)

  useEffect(() => onDesktopUpdateProgress((p) => setProgress(p)), [])

  const serverVersion = status?.version || health?.version
  const schemaVersion = status?.schema_version ?? health?.schema_version
  const mismatch = isVersionMismatch(APP_VERSION, serverVersion)
  const localOnly = hasLocalCore() && !server()
  const secureTransport =
    typeof status?.secure_transport === "boolean"
      ? status.secure_transport
      : typeof location !== "undefined" && (location.protocol === "https:" || location.protocol === "mygo:")

  return (
    <>
      <BentoCard title="版本与平台" action={<Badge tone="neutral">{platformLabel()}</Badge>}>
        <div className="flex flex-col">
          <CleanRow title="客户端版本">
            <Badge tone="accent" className="tabular-nums">{formatVersionTag(APP_VERSION)}</Badge>
          </CleanRow>
          <CleanRow className="border-t border-[var(--edge)]" title="服务端版本">
            <Badge tone="neutral" className="tabular-nums">{formatVersionTag(serverVersion)}</Badge>
          </CleanRow>
          <CleanRow className="border-t border-[var(--edge)]" title="数据库 Schema">
            <Badge tone="neutral" className="tabular-nums">
              {typeof schemaVersion === "number" ? `V${schemaVersion}` : "未知"}
            </Badge>
          </CleanRow>
        </div>
        {mismatch && (
          <div role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--tone-amber-bg)] px-3 py-2.5 text-[12.5px] text-[var(--tone-amber)]">
            <AlertTriangle size={15} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              客户端（{formatVersionTag(APP_VERSION)}）与服务端（{formatVersionTag(serverVersion)}）主次版本不一致，建议升级至相同版本以确保功能兼容。
            </span>
          </div>
        )}
      </BentoCard>

      <BentoCard title="更新检测">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl<UpdateChannel>
              value={channel}
              items={{ stable: "稳定版", beta: "测试版" }}
              onChange={(next) => void setChannel(next)}
              className="[&>button]:px-2.5"
            />
            <Button size="sm" variant="secondary" loading={isChecking} onClick={() => void checkNow()}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
              <span>检查更新</span>
            </Button>
          </div>

          {updateInfo?.rolledBack && (
            <div role="alert" className="flex items-start gap-2 rounded-xl bg-[var(--tone-amber-bg)] px-3 py-2.5 text-[12.5px] text-[var(--tone-amber)]">
              <RotateCcw size={15} strokeWidth={1.75} className="mt-0.5 shrink-0" aria-hidden />
              <span>上次更新启动异常，已自动回滚至稳定版本。</span>
            </div>
          )}

          {updateError && (
            <div role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]">
              {updateError}
            </div>
          )}

          {progress && (
            <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/50 p-3 text-[12px]" aria-live="polite">
              <div className="flex items-center justify-between text-[var(--ink-secondary)]">
                <span>正在更新（{progress.stage}）</span>
                <span className="font-medium tabular-nums">{Math.round(progress.percent)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--edge)]">
                <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200" style={{ width: `${Math.max(4, progress.percent)}%` }} />
              </div>
            </div>
          )}

          {updateInfo && !updateError && (
            <div className="grid gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/50 p-3 text-[12.5px]">
              {!updateInfo.enabled ? (
                <span className="text-[var(--muted)]">服务端已关闭自动更新检查</span>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                      <CheckCircle2 size={15} strokeWidth={1.75} className="text-[var(--accent-ink)]" aria-hidden />
                      {updateInfo.hasUpdate ? `发现新版本 ${formatVersionTag(updateInfo.latestVersion)}` : "已是最新版本"}
                    </span>
                    <div className="flex items-center gap-2">
                      {updateInfo.hasUpdate && (
                        <Button size="sm" variant="primary" onClick={() => setDialogOpen(true)}>查看更新详情</Button>
                      )}
                      {updateInfo.releaseUrl && /^https?:\/\//i.test(updateInfo.releaseUrl) && (
                        <a href={updateInfo.releaseUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-ink)] hover:underline">
                          <span>查看发布页</span>
                          <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
                        </a>
                      )}
                    </div>
                  </div>
                  {updateInfo.releaseNotes && (
                    <p className="m-0 whitespace-pre-line text-[12px] leading-relaxed text-[var(--ink-secondary)]">
                      {updateInfo.releaseNotes.length > 260 ? `${updateInfo.releaseNotes.slice(0, 260)}…` : updateInfo.releaseNotes}
                    </p>
                  )}
                  {updateInfo.hasUpdate && (
                    <p className="m-0 border-t border-[var(--edge)] pt-2 text-[12px] text-[var(--muted)]">
                      升级指引：{upgradeHint()}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {skippedVersion && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--edge)] px-3 py-2 text-[12px] text-[var(--muted)]">
              <span>已跳过版本 {formatVersionTag(skippedVersion)}</span>
              <Button size="sm" variant="ghost" onClick={clearSkipped}>清除跳过记录</Button>
            </div>
          )}
        </div>
      </BentoCard>

      <BentoCard title="部署自检">
        <div className="flex flex-col">
          <CleanRow title="JWT 密钥持久化" sub={status?.jwt_secret_persistent === false ? "未配置 LEDGER_JWT_SECRET，重启后登录态将失效" : undefined}>
            <CheckBadge ok={status?.jwt_secret_persistent} yes="已持久化" no="未持久化" />
          </CleanRow>
          <CleanRow className="border-t border-[var(--edge)]" title="静态加密" sub={status?.encryption_enabled === false ? "未配置 LEDGER_ENCRYPTION_KEY，通道密钥明文存储" : undefined}>
            <CheckBadge ok={status?.encryption_enabled} yes="已加密" no="未加密" />
          </CleanRow>
          <CleanRow className="border-t border-[var(--edge)]" title="HTTPS 传输" sub={localOnly ? "本机零端口同源运行，无需配置 HTTPS" : !secureTransport ? "生产环境建议通过反向代理启用 HTTPS" : undefined}>
            {localOnly ? <Badge tone="accent">本机同源</Badge> : <CheckBadge ok={secureTransport} yes="安全传输" no="非 HTTPS" />}
          </CleanRow>
        </div>
      </BentoCard>

      {updateInfo && (
        <UpdateAvailableDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          update={updateInfo}
          progress={progress}
          onSkipVersion={skipVersion}
        />
      )}
    </>
  )
}
