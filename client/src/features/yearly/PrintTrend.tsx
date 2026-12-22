import { area, curveMonotoneX, line } from "d3-shape"
import type { YearMonth } from "./api"

// The interactive chart measures its screen container. Use a fixed viewBox
// for paper so that printing from a phone gives the same plot as desktop.
export function PrintTrend({ months }: { months: YearMonth[] }) {
  const values = months.map((row) => row.balance_cents)
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (low === high) return null
  const x = (_: number, i: number) => 28 + i * 52
  const y = (value: number) => 6 + 54 * ((high - value) / (high - low))
  const fill = area<number>().curve(curveMonotoneX).x(x).y0(y(0)).y1(y)
  const stroke = line<number>().curve(curveMonotoneX).x(x).y(y)
  return (
    <figure className="yearly-plot hidden">
      <figcaption>每月净额（元）</figcaption>
      <svg viewBox="0 0 628 84" className="w-full" aria-hidden>
        <path d={fill(values) ?? ""} fill="currentColor" fillOpacity="0.08" />
        <line x1="20" x2="608" y1={y(0)} y2={y(0)} stroke="currentColor" strokeDasharray="3 3" />
        <text x="0" y={y(0) + 4} fontSize="11">0</text>
        <path d={stroke(values) ?? ""} fill="none" stroke="currentColor" strokeWidth="1.8" />
        {values.map((value, i) => (
          <g key={i}>
            <circle cx={x(value, i)} cy={y(value)} r="2.6" />
            <text x={x(value, i)} y="80" fontSize="11" textAnchor="middle">{i + 1}月</text>
          </g>
        ))}
      </svg>
    </figure>
  )
}
