export function ThemePreviewStrip({ hideAmounts }: { hideAmounts: boolean }) {
  return (
    <div
      aria-label="多端主题实时预览"
      className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)] px-3.5 py-3"
    >
      <div className="flex min-w-0 items-end gap-2" aria-hidden="true">
        <div className="grid h-[58px] w-[96px] shrink-0 grid-cols-[20px_1fr] overflow-hidden rounded-[8px] border border-[var(--edge-strong)] bg-[var(--card)] shadow-[0_2px_6px_rgba(0,0,0,0.06)]">
          <div className="flex flex-col gap-1 border-r border-[var(--edge)] bg-[var(--slot)] p-1">
            <span className="h-[5px] w-full rounded-[2px] bg-[var(--accent)]" />
            <span className="h-[3px] w-4/5 rounded-[2px] bg-[var(--slot-hover)]" />
            <span className="h-[3px] w-3/4 rounded-[2px] bg-[var(--slot-hover)]" />
          </div>
          <div className="flex flex-col justify-between p-1.5">
            <div>
              <div className="text-[9px] font-bold leading-tight text-[var(--ink)] tabular-nums">
                {hideAmounts ? "¥••••" : "¥13,901"}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[7.5px] font-semibold leading-tight tabular-nums">
                <span className="text-[var(--income)]">{hideAmounts ? "+••" : "+6.2k"}</span>
                <span className="text-[var(--danger)]">{hideAmounts ? "−••" : "−1.8k"}</span>
              </div>
            </div>
            <svg viewBox="0 0 60 12" className="h-3 w-full overflow-visible">
              <path
                d="M1 10 C12 9, 18 4, 28 6 S46 2, 59 4"
                fill="none"
                stroke="var(--chart-expense)"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>

        <div className="flex h-[44px] w-[50px] shrink-0 flex-col justify-between rounded-[7px] border border-[var(--edge-strong)] bg-[var(--card)] p-1.5 max-[360px]:hidden">
          <div className="text-[8px] font-bold leading-tight text-[var(--ink)] tabular-nums">
            {hideAmounts ? "¥•••" : "¥13.9k"}
          </div>
          <div className="h-[4px] overflow-hidden rounded-full bg-[var(--warn-soft)]">
            <div className="h-full w-3/4 bg-[var(--warn)]" />
          </div>
        </div>

        <div className="flex h-[40px] w-[28px] shrink-0 flex-col items-center justify-between rounded-[6px] border border-[var(--edge-strong)] bg-[var(--card)] p-1">
          <div className="h-[3px] w-full rounded-full bg-[var(--income-soft)]">
            <div className="h-full w-2/3 rounded-full bg-[var(--income)]" />
          </div>
          <span className="size-2.5 rounded-full bg-[var(--accent)]" />
        </div>
      </div>

      <div className="ml-auto flex shrink-0 flex-col items-end gap-1.5">
        <span className="rounded-[8px] bg-[var(--accent)] px-2.5 py-1 text-[11.5px] font-semibold leading-tight text-[var(--on)] whitespace-nowrap">
          + 记一笔
        </span>
        <div className="flex items-center gap-1">
          <span className="rounded-[6px] bg-[var(--income-soft)] px-1.5 py-0.5 text-[10px] font-semibold leading-tight text-[var(--income)] whitespace-nowrap">
            收入
          </span>
          <span className="rounded-[6px] bg-[var(--warn-soft)] px-1.5 py-0.5 text-[10px] font-semibold leading-tight text-[var(--warn)] whitespace-nowrap tabular-nums">
            预算 75%
          </span>
        </div>
      </div>
    </div>
  )
}
