import { useState } from "react"
import { FilterChip } from "@/components/bento"
import { Button, Input } from "@/components/ui"
import { decimal, evalMoneyCents } from "@/core"

function formatAmountChip(minCents: string, maxCents: string): string {
  if (!minCents && !maxCents) return "金额"
  const fmt = (c: string) => `¥${decimal(Number(c))}`
  if (minCents && maxCents) return `${fmt(minCents)} ~ ${fmt(maxCents)}`
  if (minCents) return `>= ${fmt(minCents)}`
  return `<= ${fmt(maxCents)}`
}

export function LedgerAmountFilterChip({
  minCents,
  maxCents,
  onApply,
}: {
  minCents: string
  maxCents: string
  onApply: (min: string, max: string) => void
}) {
  const [minRaw, setMinRaw] = useState(() => (minCents ? decimal(Number(minCents)) : ""))
  const [maxRaw, setMaxRaw] = useState(() => (maxCents ? decimal(Number(maxCents)) : ""))
  const [error, setError] = useState("")

  const applyRange = (close: () => void, overrideMin?: string, overrideMax?: string) => {
    const nextMinRaw = (overrideMin ?? minRaw).trim()
    const nextMaxRaw = (overrideMax ?? maxRaw).trim()
    let minOut = ""
    let maxOut = ""
    try {
      if (nextMinRaw) {
        const cents = evalMoneyCents(nextMinRaw)
        if (cents < 0) throw Error("金额不能为负")
        minOut = String(cents)
      }
      if (nextMaxRaw) {
        const cents = evalMoneyCents(nextMaxRaw)
        if (cents < 0) throw Error("金额不能为负")
        maxOut = String(cents)
      }
      if (minOut && maxOut && Number(minOut) > Number(maxOut)) {
        throw Error("最低金额不能高于最高金额")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "金额无效")
      return
    }
    setError("")
    if (overrideMin !== undefined) setMinRaw(overrideMin)
    if (overrideMax !== undefined) setMaxRaw(overrideMax)
    onApply(minOut, maxOut)
    close()
  }

  return (
    <FilterChip
      label={formatAmountChip(minCents, maxCents)}
      active={Boolean(minCents || maxCents)}
      onClear={() => {
        setMinRaw("")
        setMaxRaw("")
        setError("")
        onApply("", "")
      }}
    >
      {(close) => (
        <div className="grid w-[228px] gap-2">
          <div className="flex items-center gap-1.5">
            <Input
              inputMode="decimal"
              value={minRaw}
              onChange={(e) => { setMinRaw(e.target.value); setError("") }}
              placeholder="最低元"
              aria-label="最低金额"
              className="h-9 text-[13px]"
            />
            <span className="text-[12px] text-[var(--muted)]">-</span>
            <Input
              inputMode="decimal"
              value={maxRaw}
              onChange={(e) => { setMaxRaw(e.target.value); setError("") }}
              placeholder="最高元"
              aria-label="最高金额"
              className="h-9 text-[13px]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["100", "500", "1000"] as const).map((preset) => (
              <Button
                key={preset}
                variant="soft"
                size="sm"
                className="h-7 rounded-full px-2.5 text-[11.5px]"
                onClick={() => applyRange(close, preset, "")}
              >
                &gt;= ¥{preset}
              </Button>
            ))}
          </div>
          {error && <p className="m-0 text-[11.5px] text-[var(--danger)]">{error}</p>}
          <Button variant="primary" size="sm" onClick={() => applyRange(close)}>应用金额</Button>
        </div>
      )}
    </FilterChip>
  )
}
