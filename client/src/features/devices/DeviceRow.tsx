import { Laptop, Smartphone, Tablet } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import type { Device } from "./api"

const localTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
})

function Stamp({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 sm:flex-col">
      <dt className="text-[var(--muted)]">{label}</dt>
      <dd className="m-0 tabular-nums text-[var(--ink-secondary)]">
        {value ? <time dateTime={value}>{localTime.format(new Date(value))}</time> : "尚未同步"}
      </dd>
    </div>
  )
}

interface Props {
  item: Device
  onRevoke: () => void
  disabled: boolean
  loading: boolean
}

export function DeviceRow({ item, onRevoke, disabled, loading }: Props) {
  const Icon = /ipad|平板/i.test(item.platform) ? Tablet : /ios|android|手机/i.test(item.platform) ? Smartphone : Laptop
  return (
    <li className="border-b border-[var(--edge)] py-4 first:pt-0 last:border-0 last:pb-0">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--slot)] text-[var(--ink-secondary)]">
          <Icon size={20} strokeWidth={1.75} aria-hidden />
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 className="m-0 text-[15px] font-medium text-[var(--ink)]">{item.device_name}</h3>
          <div className="text-[12px] text-[var(--muted)]">{item.platform} · 会话 #{item.id}</div>
        </div>
        {item.is_current ? <Badge tone="accent">当前设备</Badge> : (
          <Button
            variant="soft"
            aria-label={`退出 ${item.device_name} 会话 #${item.id}`}
            disabled={disabled}
            loading={loading}
            onClick={onRevoke}
          >远程退出</Button>
        )}
      </div>
      <dl className="mt-3 mb-0 grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-2 sm:pl-[52px] xl:grid-cols-4">
        <Stamp label="最后活动" value={item.last_active_at} />
        <Stamp label="最后同步" value={item.last_sync_at} />
        <Stamp label="登录时间" value={item.created_at} />
        <Stamp label="到期时间" value={item.expires_at} />
      </dl>
    </li>
  )
}
