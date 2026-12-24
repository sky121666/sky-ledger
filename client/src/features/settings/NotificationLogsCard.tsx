import { useState } from "react"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, SegmentedControl } from "@/components/ui"
import { useNotificationLogs } from "./notificationConfig"

const filters = { "": "全部", sent: "已送达", failed: "失败" }
const collapsedCount = 10

export function NotificationLogsCard() {
  const [status, setStatus] = useState<keyof typeof filters>("")
  const [expanded, setExpanded] = useState(false)
  const { data, isPlaceholderData, isPending, isError } = useNotificationLogs(status)
  const logs = isPlaceholderData ? [] : data?.items ?? []

  if (!status && !isPending && !isPlaceholderData && !isError && logs.length === 0) return null

  return (
    <BentoCard title="推送记录">
      <SegmentedControl
        value={status}
        items={filters}
        onChange={(value) => {
          setStatus(value)
          setExpanded(false)
        }}
      />
      {logs.length === 0 ? (
        <p className="m-0 py-4 text-center text-[13px] text-[var(--muted)]">
          {isPending || isPlaceholderData ? "正在加载记录…" : isError ? "推送记录加载失败" : "暂无推送记录"}
        </p>
      ) : (
        <div className="flex flex-col">
          {(expanded ? logs : logs.slice(0, collapsedCount)).map((log) => (
            <CleanRow
              key={log.id}
              title={
                <span className="flex items-center gap-2">
                  <span className="truncate">{log.title}</span>
                  <Badge tone={log.status === "sent" ? "accent" : "danger"}>{log.status === "sent" ? "已送达" : "失败"}</Badge>
                </span>
              }
              sub={[log.channel_name, log.created_at.slice(0, 16).replace("T", " "), `${log.latency_ms} ms`, log.error].filter(Boolean).join(" · ")}
            />
          ))}
          {logs.length > collapsedCount && (
            <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? "收起" : `展开更多（共 ${logs.length} 条）`}
            </Button>
          )}
        </div>
      )}
    </BentoCard>
  )
}
