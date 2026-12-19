import { RefreshCw } from "lucide-react"
import { BrandMark } from "@/components/bento"
import { Button, Card, CardHeader, CardTitle } from "@/components/ui"
import { client } from "@/core"
import { AuthCardForm, ConnectionForm, LockCard } from "./AuthCard"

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
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg)] px-5 py-12">
      <BrandMark className="mb-6" />
      <Card className="w-full max-w-[360px] p-7">
        <LockCard onUnlock={onUnlock} onFallback={onFallback} />
      </Card>
    </main>
  )
}

export function Identity({ initialized }: { initialized?: boolean }) {
  const title =
    initialized === undefined ? "连接 sky账本" : initialized ? "登录" : "创建 sky账本"

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg)] px-5 py-12">
      <BrandMark className="mb-6" />
      <Card className="w-full max-w-[388px] p-7">
        <CardHeader className="mb-5">
          <CardTitle className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--ink)]">
            {title}
          </CardTitle>
        </CardHeader>
        {initialized !== undefined ? (
          <AuthCardForm initialized={initialized} />
        ) : (
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => client.invalidateQueries()}
          >
            <RefreshCw size={15} />
            重新连接
          </Button>
        )}
        <Connection />
      </Card>
    </main>
  )
}
