export function ThemePreviewStrip({ hideAmounts }: { hideAmounts: boolean }) {
  return (
    <div
      aria-label="多端主题实时预览"
      className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/75 px-3.5 py-3"
    >
      <div className="flex min-w-0 items-end gap-2" aria-hidden="true">
        <div className="grid h-[54px] w-[86px] shrink-0 grid-cols-[20px_1fr] overflow-hidden rounded-[7px] border border-[var(--edge-strong)] bg-[var(--card)] shadow-[0_2px_6px_rgba(0,0,0,0.06)]">
          <div className="flex flex-col gap-1 border-r border-[var(--edge)] bg-[var(--bg)] p-1">
            <span className="h-[5px] w-full rounded-[2px] bg-[var(--accent)]" />
            <span className="h-[3px] w-4/5 rounded-[2px] bg-[var(--slot-hover)]" />
            <span className="h-[3px] w-3/4 rounded-[2px] bg-[var(--slot-hover)]" />
          </div>
          <div className="flex flex-col justify-between p-1.5">
            <div>
              <div className="text-[9px] font-bold leading-tight text-[var(--ink)] tabular-nums">
                {hideAmounts ? "¥••••" : "¥13,901"}
              </div>
              <div className="text-[8px] font-semibold leading-tight text-[var(--danger)] tabular-nums">
                {hideAmounts ? "−••" : "−¥81.00"}
              </div>
            </div>
            <div className="h-[4px] overflow-hidden rounded-full bg-[var(--accent-soft)]">
              <div className="h-full w-2/3 bg-[var(--accent)]" />
            </div>
          </div>
        </div>

        <div className="flex h-[42px] w-[46px] shrink-0 flex-col justify-between rounded-[7px] border border-[var(--edge-strong)] bg-[var(--card)] p-1.5 max-[360px]:hidden">
          <div className="text-[8px] font-bold leading-tight text-[var(--ink)] tabular-nums">
            {hideAmounts ? "¥•••" : "¥13.9k"}
          </div>
          <div className="h-[4px] overflow-hidden rounded-full bg-[var(--accent-soft)]">
            <div className="h-full w-2/3 bg-[var(--accent)]" />
          </div>
        </div>

        <div className="flex h-[38px] w-[26px] shrink-0 flex-col items-center justify-between rounded-[6px] border border-[var(--edge-strong)] bg-[var(--card)] p-1">
          <div className="h-[3px] w-full rounded-full bg-[var(--accent-soft)]">
            <div className="h-full w-2/3 rounded-full bg-[var(--accent)]" />
          </div>
          <span className="size-2 rounded-full bg-[var(--accent)]" />
        </div>
      </div>

      <div className="ml-auto flex shrink-0 flex-col items-end gap-1.5">
        <span className="rounded-[8px] bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold leading-tight text-[var(--on)] whitespace-nowrap">
          + 记一笔
        </span>
        <span className="rounded-[6px] bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold leading-tight text-[var(--accent-ink)] whitespace-nowrap tabular-nums">
          预算 62%
        </span>
      </div>
    </div>
  )
}
