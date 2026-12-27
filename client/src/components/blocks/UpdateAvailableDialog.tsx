import { useState } from "react"
import { ArrowRight, Check, Copy, Download, ExternalLink, RefreshCw, Sparkles } from "lucide-react"
import { Badge, Button, ResponsiveModal, buttonVariants } from "@/components/ui"
import { notify } from "@/core"
import { cn } from "@/lib/utils"
import {
  installAndroidApk,
  installDesktopUpdate,
  mygoPlatform,
  openMobileExternalUrl,
  type DesktopUpdateProgress,
} from "@/platform/desktopBridge"
import { getPlatformKind } from "@/platform/platformBridge"
import { formatVersionTag, type NormalizedUpdate } from "@/platform/updateChecker"

const DOCKER_UPDATE_CMD = "docker compose pull && docker compose up -d"
const STAGE_LABELS: Record<string, string> = {
  checking: "正在检查更新包…",
  downloading: "正在下载更新包…",
  verifying: "正在校验文件完整性…",
  installing: "正在安装并准备重启…",
  relaunching: "正在重启应用…",
}

const isSafeExternalUrl = (url?: string): url is string =>
  Boolean(url && /^(https?|itms-apps|itms-beta):\/\//i.test(url.trim()))

function openFallbackUrl(url?: string) {
  if (isSafeExternalUrl(url) && typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer")
}

function desktopDownloadUrl(update: NormalizedUpdate): string {
  const mp = mygoPlatform()
  if (mp === "darwin" && update.assets.macos_dmg?.url) return update.assets.macos_dmg.url
  if (mp === "windows" && update.assets.windows_exe?.url) return update.assets.windows_exe.url
  return update.releaseUrl
}

export interface UpdateAvailableDialogProps {
  open: boolean
  onClose: () => void
  update: NormalizedUpdate
  progress?: DesktopUpdateProgress | null
  onSkipVersion: (version: string) => void
}

export function UpdateAvailableDialog({ open, onClose, update, progress, onSkipVersion }: UpdateAvailableDialogProps) {
  const [busy, setBusy] = useState(false)
  const [apkDownloading, setApkDownloading] = useState(false)
  const [copied, setCopied] = useState(false)

  const kind = getPlatformKind()
  const isMygo = typeof window !== "undefined" && Boolean(window.mygo)
  const activeProgress = progress ?? (apkDownloading ? { stage: "downloading", percent: -1 } : null)
  const releaseHref = isSafeExternalUrl(update.releaseUrl) ? update.releaseUrl : ""

  async function handleDesktopInstall() {
    if (busy) return
    if (!update.canAutoUpdate || !isMygo) return openFallbackUrl(desktopDownloadUrl(update))
    setBusy(true)
    try {
      const res = await installDesktopUpdate()
      if (res.status === "manual") {
        notify("当前版本未启用自动签名更新，已打开手动下载页")
        openFallbackUrl(res.url || desktopDownloadUrl(update))
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "自动更新失败，请手动下载安装包")
    } finally {
      setBusy(false)
    }
  }

  async function handleAndroidInstall() {
    if (busy) return
    const apk = update.assets.android_apk
    if (!isMygo || !apk?.url) {
      if (isMygo && isSafeExternalUrl(update.releaseUrl)) {
        await openMobileExternalUrl(update.releaseUrl).catch(() => openFallbackUrl(update.releaseUrl))
      } else {
        openFallbackUrl(apk?.url || update.releaseUrl)
      }
      return
    }
    setBusy(true)
    setApkDownloading(true)
    try {
      const res = await installAndroidApk(apk.url, apk.sha256 ?? "")
      if (res.status === "permission_required") notify("请在系统设置中允许安装未知来源应用后重试")
      else if (res.status === "installer_launched") notify("已启动系统安装程序")
      else if (res.error) notify(res.error)
    } catch (err) {
      notify(err instanceof Error ? err.message : "APK 下载安装失败，请稍后重试")
    } finally {
      setBusy(false)
      setApkDownloading(false)
    }
  }

  async function handleIosUpdate() {
    const target = update.assets.ios_ipa?.url || update.releaseUrl
    if (!isSafeExternalUrl(target)) return
    if (!isMygo) return openFallbackUrl(target)
    try {
      await openMobileExternalUrl(target)
    } catch (err) {
      notify(err instanceof Error ? err.message : "打开更新链接失败")
    }
  }

  async function handleCopyDocker() {
    try {
      await navigator.clipboard.writeText(DOCKER_UPDATE_CMD)
      setCopied(true)
      notify("已复制 Docker 更新命令")
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      notify("复制失败，请手动复制命令")
    }
  }

  const footer = (
    <div className="flex flex-col gap-2">
      {kind === "desktop" && (
        <Button className="w-full" loading={busy} onClick={() => void handleDesktopInstall()}>
          {update.canAutoUpdate ? <RefreshCw size={15} strokeWidth={1.75} aria-hidden /> : <Download size={15} strokeWidth={1.75} aria-hidden />}
          <span>{update.canAutoUpdate ? "立即下载并重启更新" : "前往下载安装包"}</span>
        </Button>
      )}
      {kind === "android" && (
        <Button className="w-full" loading={busy} onClick={() => void handleAndroidInstall()}>
          <Download size={15} strokeWidth={1.75} aria-hidden />
          <span>下载并安装 APK</span>
        </Button>
      )}
      {kind === "ios" && (
        <Button className="w-full" onClick={() => void handleIosUpdate()}>
          <ExternalLink size={15} strokeWidth={1.75} aria-hidden />
          <span>前往更新</span>
        </Button>
      )}
      {kind === "web" && (
        <div className="flex flex-wrap gap-2">
          <Button className="flex-1" onClick={() => void handleCopyDocker()}>
            {copied ? <Check size={15} strokeWidth={1.75} aria-hidden /> : <Copy size={15} strokeWidth={1.75} aria-hidden />}
            <span>{copied ? "已复制更新命令" : "复制 Docker 更新命令"}</span>
          </Button>
          {releaseHref && (
            <a href={releaseHref} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "secondary" }), "no-underline")}>
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
              <span>查看发布页</span>
            </a>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <Button variant="ghost" size="sm" onClick={() => { if (update.latestVersion) onSkipVersion(update.latestVersion); onClose() }}>
          跳过此版本
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose}>稍后提醒</Button>
      </div>
    </div>
  )

  return (
    <ResponsiveModal open={open} title="发现新版本" onClose={onClose} footer={footer}>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-chip)] border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-1 text-[12.5px] font-semibold text-[var(--ink)] tabular-nums">
            <Sparkles size={13} strokeWidth={1.75} className="text-[var(--accent-ink)]" aria-hidden />
            <span>{formatVersionTag(update.currentVersion)}</span>
            <ArrowRight size={12} strokeWidth={1.75} className="text-[var(--muted)]" aria-hidden />
            <span className="text-[var(--accent-ink)]">{formatVersionTag(update.latestVersion)}</span>
          </span>
          <Badge tone={update.channel === "beta" ? "warn" : "accent"}>{update.channel === "beta" ? "测试版" : "稳定版"}</Badge>
          {update.publishedAt && <span className="text-[11.5px] text-[var(--muted)] tabular-nums">{update.publishedAt.slice(0, 10)}</span>}
        </div>
        <div className="max-h-56 overflow-y-auto rounded-xl border border-[var(--edge)] bg-[var(--slot)]/50 p-3.5 text-[13px] leading-relaxed whitespace-pre-line text-[var(--ink-secondary)]">
          {update.releaseNotes.trim() || "本次更新包含稳定性改进与细节优化，建议升级至最新版本。"}
        </div>
        {kind === "web" && (
          <div className="rounded-xl border border-[var(--edge)] bg-[var(--slot)]/40 px-3 py-2 font-mono text-[12px] text-[var(--ink-secondary)] select-all">
            {DOCKER_UPDATE_CMD}
          </div>
        )}
        {activeProgress && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/50 p-3" aria-live="polite">
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-secondary)]">
              <span>{STAGE_LABELS[activeProgress.stage] ?? activeProgress.stage}</span>
              {activeProgress.percent >= 0 && <span className="font-medium tabular-nums">{Math.round(activeProgress.percent)}%</span>}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--edge)]">
              <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200" style={{ width: activeProgress.percent >= 0 ? `${Math.max(4, activeProgress.percent)}%` : "60%" }} />
            </div>
            {activeProgress.error && <p className="m-0 text-[12px] text-[var(--danger)]">{activeProgress.error}</p>}
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
