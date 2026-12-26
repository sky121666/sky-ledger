import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { Badge, Button, HelpTip } from "@/components/ui"
import { JoinFamily } from "@/features/books"
import { client, defaultPreferences } from "@/core"
import { serverReady } from "@/platform/bookSession"
import { AuthCardForm } from "./AuthCard"
import { AuthTray } from "./AuthChrome"
import { LedgerMark } from "./LedgerMark"
import { ConnectionForm, LockCard } from "./LockCard"
import { PairingLoginBox } from "./PairingLoginBox"
import { databaseLabel } from "./api"

export function Connection({ className }: { className?: string }) {
  return <ConnectionForm className={className} />
}

export function LockScreen({
  onUnlock,
  onFallback,
}: {
  onUnlock: () => Promise<unknown>
  onFallback: () => void
}) {
  const brandTitle = defaultPreferences.brand_title

  return (
    <AuthTray split={false} brandTitle={brandTitle}>
      <LockCard title={brandTitle} onUnlock={onUnlock} onFallback={onFallback} />
    </AuthTray>
  )
}

export function Identity({
  initialized,
  dbDriver,
  encryptionEnabled,
  statusError,
}: {
  initialized?: boolean
  dbDriver?: "sqlite" | "postgres"
  encryptionEnabled?: boolean
  statusError?: string
}) {
  const brandTitle = defaultPreferences.brand_title
  const [retrying, setRetrying] = useState(false)
  const dbLabel = databaseLabel(dbDriver)
  const unconfigured = initialized === undefined && !serverReady()
  const connFailed = initialized === undefined && serverReady()
  const initDesc =
    dbDriver === "postgres"
      ? "设置管理员账号，数据持久化保存在 PostgreSQL 服务"
      : dbDriver === "sqlite" ? "设置管理员账号，数据保存在本地 SQLite 数据库" : "设置管理员账号，开始创建账本"

  const handleReconnect = () => {
    if (retrying) return
    setRetrying(true)
    void client.invalidateQueries().finally(() => setRetrying(false))
  }

  return (
    <AuthTray split brandTitle={brandTitle}>
      <div className="mb-6 flex flex-col items-center text-center lg:hidden">
        <LedgerMark icon={defaultPreferences.brand_icon} />
        <h1 className="mt-3.5 text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
          {unconfigured ? `欢迎使用 ${brandTitle}` : brandTitle}
        </h1>
        {initialized === false && (
          <div className="mt-2 flex flex-wrap justify-center gap-1.5">
            <Badge tone="accent">步骤 1/3 · 创建管理员</Badge>
            {dbLabel && <Badge tone="neutral">{dbLabel}</Badge>}
            {encryptionEnabled === false && <Badge tone="warn">未加密</Badge>}
          </div>
        )}
        {unconfigured && (
          <p className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">
            请先通过扫码配对登录，或填写自建服务器地址连接账本
          </p>
        )}
        {connFailed && (
          <>
            <Badge tone="warn" className="mt-2">
              服务未就绪
            </Badge>
            <p role="alert" className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">
              {statusError || "暂时无法连接到账本服务"}
            </p>
          </>
        )}
      </div>

      <div className="mb-6 hidden lg:block">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0 text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
            {initialized === false ? "创建账本" : unconfigured ? `欢迎使用 ${brandTitle}` : connFailed ? "服务未就绪" : "欢迎回来"}
          </h1>
          {initialized === false && (
            <HelpTip label="数据存储与加密说明">
              {initDesc}
            </HelpTip>
          )}
          {initialized === false && <Badge tone="accent">步骤 1/3</Badge>}
          {initialized === false && dbLabel && <Badge tone="neutral">{dbLabel}</Badge>}
          {initialized === false && encryptionEnabled === false && <Badge tone="warn">未加密</Badge>}
        </div>
        {unconfigured && (
          <p className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">
            请先通过扫码配对登录，或填写自建服务器地址连接账本
          </p>
        )}
        {connFailed && (
          <p role="alert" className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">{statusError || "暂时无法连接到账本服务"}</p>
        )}
      </div>

      {initialized !== undefined ? (
        <AuthCardForm key={String(initialized)} initialized={initialized} />
      ) : connFailed ? (
        <Button
          variant="primary"
          size="lg"
          loading={retrying}
          className="btn-auth-primary w-full"
          onClick={handleReconnect}
        >
          <span>重新连接</span>
          <RefreshCw aria-hidden size={15} />
        </Button>
      ) : null}
      {initialized && <JoinFamily />}
      {initialized !== false && <PairingLoginBox primary={unconfigured} />}
      <Connection />
    </AuthTray>
  )
}
