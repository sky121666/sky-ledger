import { useEffect, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { QrCode, RefreshCw } from "lucide-react"
import { BentoCard, PageTopBar } from "@/components/bento"
import { Button, useConfirm } from "@/components/ui"
import { invalidateTransactions, notify } from "@/core"
import { devicesKey, listDevices, revoke, type Device } from "./api"
import { DeviceRow } from "./DeviceRow"
import { PairingModal } from "./PairingModal"

export function DevicesPage() {
  const ask = useConfirm()
  const client = useQueryClient()
  const [warning, setWarning] = useState("")
  const [pairingOpen, setPairingOpen] = useState(false)
  const query = useQuery({
    queryKey: devicesKey,
    queryFn: listDevices,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    networkMode: "always",
    refetchOnWindowFocus: true,
  })
  useEffect(() => {
    // 同一秒内的多次同步可能时间相同。只要成功刷新且存在异地同步，就重新核对账务。
    if (!query.isError && query.data?.some(d => !d.is_current && d.last_sync_at)) void invalidateTransactions(client)
  }, [client, query.data, query.dataUpdatedAt, query.isError])

  const mutation = useMutation({
    mutationFn: revoke,
    networkMode: "always",
    retry: false,
    onSuccess: (count) => notify(count ? `已退出 ${count} 个登录会话` : "其他设备均已退出"),
    onError: (error) => setWarning(error instanceof TypeError ? "未收到退出结果，请联网后刷新确认。" : error.message),
    onSettled: () => client.invalidateQueries({ queryKey: devicesKey }),
  })
  const devices = query.data ?? []
  const others = devices.filter((d) => !d.is_current).length
  const busy = query.isFetching || mutation.isPending

  async function confirmExit(target: Device | "others") {
    if (busy) return
    const accepted = await ask({
      title: target === "others" ? "退出所有其他设备？" : `退出会话 #${target.id}？`,
      description: target === "others"
        ? "其他设备需要重新登录才能访问账本。当前设备会保持登录。"
        : `${target.device_name}（${target.platform}）需要重新登录才能访问账本。当前设备会保持登录。`,
      confirmLabel: "确认退出",
      destructive: true,
    })
    if (!accepted) return
    setWarning("")
    mutation.mutate(target)
  }

  return (
    <>
      <PageTopBar title="登录设备">
        <Button variant="primary" disabled={mutation.isPending} onClick={() => setPairingOpen(true)}>
          <QrCode size={15} strokeWidth={1.75} aria-hidden />配对新设备
        </Button>
        <Button
          variant="soft"
          disabled={busy}
          loading={query.isFetching && !query.isPending}
          onClick={() => { setWarning(""); void query.refetch() }}
        >
          <RefreshCw size={15} strokeWidth={1.75} aria-hidden />刷新
        </Button>
        {!query.isError && others > 0 && (
          <Button
            variant="secondary"
            disabled={busy}
            loading={mutation.isPending && mutation.variables === "others"}
            onClick={() => void confirmExit("others")}
          >退出其他设备</Button>
        )}
      </PageTopBar>
      {warning && <p role="alert" className="mb-3 text-sm text-[var(--danger)]">{warning}</p>}
      <BentoCard>
        {query.isPending ? (
          <p role="status" className="text-sm text-[var(--muted)]">正在获取登录设备…</p>
        ) : query.isError ? (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {query.error instanceof TypeError ? "暂时无法连接服务器，请联网后刷新。" : query.error.message}
          </p>
        ) : (
          <>
            <ul className="m-0 list-none p-0" aria-label="登录会话">
              {devices.map((item) => (
                <DeviceRow
                  key={item.id}
                  item={item}
                  disabled={busy}
                  loading={mutation.isPending && mutation.variables !== "others" && mutation.variables?.id === item.id}
                  onRevoke={() => void confirmExit(item)}
                />
              ))}
            </ul>
            {others === 0 && <p className="mt-4 mb-0 text-sm text-[var(--muted)]">没有其他登录设备</p>}
          </>
        )}
      </BentoCard>
      <p className="mt-3 text-[13px] leading-relaxed text-[var(--muted)]">
        每次登录会单独列出。最后同步指离线记账记录成功同步到服务器的时间。远程退出不会清除设备上的本地数据。
      </p>
      {pairingOpen && (
        <PairingModal
          onClose={() => {
            setPairingOpen(false)
            void query.refetch()
          }}
        />
      )}
    </>
  )
}
