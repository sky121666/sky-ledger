import { Bell } from "lucide-react"
import { Button, Tip } from "@/components/ui"
import { cn } from "@/lib/utils"
import { openNotificationCenter, useNotificationUnreadCount } from "./notificationCenterStore"

interface Props {
  side?: "top" | "right" | "bottom" | "left"
  className?: string
  onOpen?: () => void
  unreadCount?: number
}

export function NotificationBellButton({ side = "bottom", className, onOpen, unreadCount }: Props) {
  const storeCount = useNotificationUnreadCount()
  const count = unreadCount ?? storeCount
  const badge = count > 99 ? "99+" : String(count)

  return (
    <Tip label={count > 0 ? `通知中心（${count} 条未处理）` : "通知中心"} side={side}>
      <Button
        variant="icon"
        size="icon-sm"
        aria-label="通知中心"
        onClick={onOpen ?? openNotificationCenter}
        className={cn("relative h-8 w-8 rounded-[var(--radius-chip)]", className)}
      >
        <Bell size={16} strokeWidth={1.75} />
        {count > 0 && (
          <span
            aria-hidden
            className="pointer-events-none absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[10px] font-semibold leading-none tabular-nums text-white"
          >
            {badge}
          </span>
        )}
      </Button>
    </Tip>
  )
}
