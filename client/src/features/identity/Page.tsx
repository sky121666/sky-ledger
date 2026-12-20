import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import { client } from "@/core"
import { readBrandTitle } from "./api"
import { AuthCardForm } from "./AuthCard"
import { AuthTray, LedgerMark } from "./AuthChrome"
import { ConnectionForm, LockCard } from "./LockCard"

export function Connection() {
  return <ConnectionForm />
}

export function LockScreen({
  onUnlock,
  onFallback,
}: {
  onUnlock: () => Promise<unknown>
  onFallback: () => void
}) {
  const [brandTitle] = useState(() => readBrandTitle())

  return (
    <AuthTray split={false} brandTitle={brandTitle}>
      <LockCard title={brandTitle} onUnlock={onUnlock} onFallback={onFallback} />
    </AuthTray>
  )
}

export function Identity({ initialized }: { initialized?: boolean }) {
  const [brandTitle] = useState(() => readBrandTitle())
  const [retrying, setRetrying] = useState(false)

  const handleReconnect = () => {
    if (retrying) return
    setRetrying(true)
    void client.invalidateQueries().finally(() => setRetrying(false))
  }

  return (
    <AuthTray split brandTitle={brandTitle}>
      <div className="mb-6 flex flex-col items-center text-center lg:hidden">
        <LedgerMark />
        <h1 className="mt-3.5 text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
          {brandTitle}
        </h1>
        {initialized === false && (
          <Badge tone="accent" className="mt-2">
            首次创建账本
          </Badge>
        )}
        {initialized === undefined && (
          <Badge tone="warn" className="mt-2">
            服务未就绪
          </Badge>
        )}
      </div>

      <div className="mb-6 hidden lg:block">
        <div className="flex items-center gap-2">
          <h1 className="m-0 text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
            {initialized === false ? "创建账本" : initialized === undefined ? "服务未就绪" : "欢迎回来"}
          </h1>
          {initialized === false && <Badge tone="accent">初始化</Badge>}
        </div>
        <p className="m-0 mt-1.5 text-[13px] text-[var(--muted)]">
          {initialized === false
            ? "设置本地管理员账号，数据仅保存在你的设备"
            : initialized === undefined
              ? "暂时无法连接到账本服务"
              : `登录 ${brandTitle} 继续管理账务与提醒`}
        </p>
      </div>

      {initialized !== undefined ? (
        <AuthCardForm key={String(initialized)} initialized={initialized} />
      ) : (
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
      )}
      <Connection />
    </AuthTray>
  )
}
