import { useNavigate } from "react-router-dom"
import { AlertTriangle, Cloud, CloudOff, CloudUpload, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"
import { getLocalSyncPresentation, useLocalSyncStatus, type LocalSyncState } from "./localSyncApi"

function PillIcon({ state }: { state: LocalSyncState }) {
  const props = { size: 13, strokeWidth: 1.75 }
  if (state === "syncing") return <RefreshCw {...props} className="animate-spin" />
  if (state === "pending") return <CloudUpload {...props} />
  if (state === "conflict") return <AlertTriangle {...props} />
  if (state === "error") return <CloudOff {...props} />
  return <Cloud {...props} />
}

const TONE_CLASSES = {
  neutral: "bg-[var(--slot)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--edge-strong)]",
  accent: "bg-[var(--slot)] text-[var(--ink-secondary)] ring-1 ring-inset ring-[var(--edge)]",
  warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
  danger: "bg-[var(--danger-soft)] text-[var(--danger)]",
} as const

export function LocalSyncPill({
  compact = false,
  onClick,
}: {
  compact?: boolean
  onClick?: () => void
}) {
  const navigate = useNavigate()
  const { data: status } = useLocalSyncStatus()

  if (!status || !status.enabled || !status.configured) {
    return null
  }

  const pres = getLocalSyncPresentation(status)
  const text = compact ? pres.shortLabel : pres.label

  return (
    <button
      type="button"
      aria-label={`云端同步：${pres.label}`}
      onClick={() => {
        if (onClick) onClick()
        else navigate("/settings?section=server")
      }}
      className={cn(
        "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-transparent text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] max-md:h-9",
        compact ? "w-9 px-0" : "px-2.5",
        TONE_CLASSES[pres.tone],
      )}
    >
      <PillIcon state={status.state} />
      {!compact && <span className="tabular-nums">{text}</span>}
    </button>
  )
}
