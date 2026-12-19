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
    <AuthTray>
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
    <AuthTray>
      <div className="mb-6 flex flex-col items-center text-center">
        <LedgerMark />
        <h1 className="mt-3.5 text-[20px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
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
      {initialized !== undefined ? (
        <AuthCardForm key={String(initialized)} initialized={initialized} />
      ) : (
        <Button
          variant="primary"
          size="lg"
          loading={retrying}
          className="w-full"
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
