import { useApp } from "@/core"

type Props = {
  from?: number
  to: number
  marker?: number
  stacked?: boolean
  muted?: boolean
}

export function Track({ from = 0, to, marker, stacked, muted }: Props) {
  const hidden = useApp().prefs.hide_amounts
  const position = (n: number) => Math.min(1, Math.max(0, n)) * 100
  const start = position(from)
  const end = position(to)
  return <div aria-hidden className="relative my-1.5 h-1.5 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot-hover)]">
    {!hidden && <>
      {stacked && <div className="absolute inset-0 bg-[var(--accent)] opacity-25" />}
      <div className="absolute inset-y-0 bg-[var(--accent)]" style={{
        left: Math.min(start, end) + "%", width: Math.abs(end - start) + "%", opacity: muted || end < start ? 0.5 : 1,
      }} />
      {marker !== undefined && <div className="absolute inset-y-0 w-0.5 bg-current ring-1 ring-[var(--on)]"
        style={{ left: `clamp(0px, ${position(marker)}%, 100% - 2px)` }} />}
    </>}
  </div>
}
