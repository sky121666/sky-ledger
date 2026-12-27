import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Bell, BookOpen, Bot, ChevronRight, Cloud, CloudUpload, Database, Info, MonitorSmartphone, ShieldCheck, SlidersHorizontal, Sparkles } from "lucide-react"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, HelpTip, Switch } from "@/components/ui"
import { run, useApiList, useApp } from "@/core"
import { api, mobile, unlock } from "@/platform/bridge"
import { isBookMember } from "@/platform/bookSession"
import { useUpdateStatus } from "@/platform/updateChecker"
import { APP_VERSION } from "@/platform/version"
import type { AIProvider, AuthStatus } from "@/types/api"
import type { SettingsSection } from "./AppearanceBentoCard"
import { SettingsLinkRow } from "./SettingsLinkRow"
import { providers } from "./api"
import { getLocalSyncPresentation, useLocalSyncStatus } from "./localSyncApi"

const rowBtn =
  "flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-3 border-t border-[var(--edge)] bg-transparent px-1 py-2 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] rounded-[var(--radius-slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"

export function SettingsSummaryColumn({ onOpen }: { onOpen: (section: SettingsSection) => void }) {
  const { prefs, update } = useApp()
  const member = isBookMember()
  const aiEnabled = prefs.ai_enabled !== false
  const { data: status } = useQuery<AuthStatus>({ queryKey: ["status"], queryFn: () => api("auth/status") as Promise<AuthStatus> })
  const { hasVisibleUpdate } = useUpdateStatus({ authenticated: status?.authenticated })
  const { data: localSync } = useLocalSyncStatus()
  const aiProviders = useApiList<AIProvider>(aiEnabled ? providers : "")
  const [bio, setBio] = useState(() => localStorage.bio === "on")

  const displayName = status?.user?.display_name || "当前账号"
  const initial = displayName.slice(0, 1).toUpperCase()
  const encrypted = status?.encryption_enabled
  const defaultProvider = aiProviders.find((item) => item.is_default)
  const visionProvider = aiProviders.find((item) => item.is_vision)
  const providerLabel = defaultProvider ? `${defaultProvider.name}${visionProvider && visionProvider.id !== defaultProvider.id ? " + 视觉" : ""}` : visionProvider ? `${visionProvider.name} + 视觉` : "仅本地解析"
  const autoCount = [prefs.ai_auto_classify, prefs.ai_auto_create_category, prefs.ai_auto_create_rules].filter(Boolean).length

  function toggleBio(next: boolean) {
    return run(async () => {
      if (!(await unlock())) throw Error("验证失败")
      localStorage.bio = next ? "on" : "off"
      setBio(next)
    })
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-1">
      <BentoCard title="账号与安全" span="auto">
        <button
          type="button"
          onClick={() => onOpen("account")}
          className="flex min-h-[54px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-slot)] bg-transparent px-1 py-2 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--accent)] text-[14px] font-semibold text-[var(--on)]">
              {initial}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] font-semibold text-[var(--ink)]">{displayName}</span>
              <span className="block truncate text-[12px] text-[var(--muted)]">昵称、密码与退出</span>
            </span>
          </span>
          <ChevronRight size={15} aria-hidden className="shrink-0 text-[var(--muted)]" />
        </button>

        {mobile && (
          <CleanRow
            className="border-t border-[var(--edge)] px-1"
            icon={
              <span className="grid size-8 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
                <ShieldCheck size={16} strokeWidth={1.75} />
              </span>
            }
            title="生物识别解锁"
          >
            <Switch checked={bio} aria-label="生物识别" onCheckedChange={toggleBio} />
          </CleanRow>
        )}

        <button type="button" onClick={() => onOpen("server")} className={rowBtn}>
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
              <ShieldCheck size={16} strokeWidth={1.75} />
            </span>
            <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">服务连接</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {typeof encrypted === "boolean"
              ? <Badge tone={encrypted ? "accent" : "warn"}>{encrypted ? "已加密" : "未加密"}</Badge>
              : <Badge tone="neutral">未知</Badge>}
            <ChevronRight size={15} aria-hidden className="text-[var(--muted)]" />
          </span>
        </button>

        {localSync && (() => {
          const syncPres = getLocalSyncPresentation(localSync)
          return (
            <button type="button" onClick={() => onOpen("server")} className={rowBtn}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
                  <Cloud size={16} strokeWidth={1.75} />
                </span>
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">云端同步</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge tone={syncPres.tone}>{syncPres.shortLabel}</Badge>
                <ChevronRight size={15} aria-hidden className="text-[var(--muted)]" />
              </span>
            </button>
          )
        })()}
        {!member && (
          <>
            <SettingsLinkRow to="/tools/books" Icon={BookOpen} title="账本与成员" hint="切换账本、邀请与共享权限" />
            <SettingsLinkRow to="/tools/devices" Icon={MonitorSmartphone} title="登录设备" hint="查看会话与远程退出" />
            <SettingsLinkRow to="/tools/notifications" Icon={Bell} title="消息通知" hint="Bark、Telegram、Webhook 与邮件" />
          </>
        )}
      </BentoCard>

      <BentoCard
        title="AI 助手"
        span="auto"
        action={<Badge tone={aiEnabled ? "accent" : "neutral"}>{aiEnabled ? "已开启" : "已关闭"}</Badge>}
      >
        <CleanRow
          className="px-1"
          icon={
            <span className="grid size-8 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
              <Bot size={16} strokeWidth={1.75} />
            </span>
          }
          title={
            <span className="inline-flex items-center gap-1.5">
              <span>启用 AI 功能</span>
              <HelpTip label="AI 功能总开关说明">
                关闭后将隐藏全站 AI 入口、小票识别、AI 查账与智能归类，后端同时拒绝一切 AI 请求；需要时可随时在此重新开启。
              </HelpTip>
            </span>
          }
        >
          <Switch
            aria-label="启用 AI 功能"
            disabled={member}
            checked={aiEnabled}
            onCheckedChange={(ai_enabled) => update({ ai_enabled })}
          />
        </CleanRow>
        {member && <p className="mt-1 px-1 text-[12px] text-[var(--muted)]">仅账本所有者可修改 AI 功能开关</p>}

        {aiEnabled && (
          <>
            <button type="button" onClick={() => onOpen("ai-provider")} className={rowBtn}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
                  <SlidersHorizontal size={16} strokeWidth={1.75} />
                </span>
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">模型服务</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-[var(--muted)]">
                <Badge tone={defaultProvider || visionProvider ? "accent" : "neutral"}>{providerLabel}</Badge>
                <ChevronRight size={15} aria-hidden />
              </span>
            </button>

            <button type="button" onClick={() => onOpen("ai-auto")} className={rowBtn}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
                  <Sparkles size={16} strokeWidth={1.75} />
                </span>
                <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">自动归类</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--muted)]">
                <span className="tabular-nums">已开 {autoCount}/3</span>
                <ChevronRight size={15} aria-hidden />
              </span>
            </button>
          </>
        )}
      </BentoCard>

      <BentoCard title="数据与备份" span="auto" className="md:col-span-2 lg:col-span-1">
        <button
          type="button"
          onClick={() => onOpen("backup")}
          className="flex min-h-[50px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-slot)] bg-transparent px-1 py-2 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)]/60 active:bg-[var(--slot)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
              <Database size={16} strokeWidth={1.75} />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] font-medium text-[var(--ink)]">本地备份与恢复</span>
              <span className="block truncate text-[12px] text-[var(--muted)]">导出、恢复、示例与清空</span>
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-[var(--muted)]">
            <span>JSON</span>
            <ChevronRight size={15} aria-hidden />
          </span>
        </button>
        {!member && <SettingsLinkRow to="/tools/remote" Icon={CloudUpload} title="远程备份" hint="WebDAV 与 S3 自动云端备份" />}
        <button type="button" onClick={() => onOpen("about")} className={rowBtn}>
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[var(--slot)] text-[var(--ink-secondary)]">
              <Info size={16} strokeWidth={1.75} />
            </span>
            <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">关于与更新</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {hasVisibleUpdate && <Badge tone="accent" className="gap-1"><span className="size-1.5 rounded-full bg-current" aria-hidden />有新版本</Badge>}
            <Badge tone="neutral" className="tabular-nums">v{APP_VERSION}</Badge>
            <ChevronRight size={15} aria-hidden className="text-[var(--muted)]" />
          </span>
        </button>
      </BentoCard>
    </div>
  )
}
