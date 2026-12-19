import { line, curveMonotoneX } from "d3-shape"
import { useState, useId } from "react"
import { MoneyText } from "./index"
import type { Row } from "@/core"
export function smooth(points: [number, number][]) {
  return line<[number, number]>().curve(curveMonotoneX)(points) || ""
}
export function BentoAreaChart({ rows = [], field = "expense_cents" }: { rows: Row[]; field?: string }) {
  const id = useId(),
    [hover, set] = useState<number>()
  if (!rows.length) return <p>暂无趋势数据</p>
  const vals = rows.map((r) => r[field]),
    max = Math.max(1, ...vals),
    min = Math.min(0, ...vals)
  const pts: [number, number][] = vals.map((v, i) => [
    vals.length === 1 ? 300 : (i * 600) / (vals.length - 1),
    144 - ((v - min) / (max - min)) * 134,
  ])
  const path = smooth(pts),
    i = hover ?? -1,
    point = pts[i]
  return (
    <>
      <div
        className="chart"
        onPointerLeave={() => set(undefined)}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          set(Math.round(((e.clientX - b.left) / b.width) * (rows.length - 1)))
        }}
      >
        <svg width="100%" height="100%" viewBox="0 0 600 150" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".22" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {pts.length > 1 ? (
            <>
              <path d={path + "L600 150H0Z"} fill={"url(#" + id + ")"} />
              <path
                d={path}
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
            </>
          ) : (
            <circle cx="300" cy={pts[0][1]} r="4" fill="currentColor" />
          )}
          {point && (
            <>
              <line x1={point[0]} y1="0" x2={point[0]} y2="150" stroke="currentColor" strokeOpacity=".26" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
              <circle cx={point[0]} cy={point[1]} r="6.5" fill="var(--card)" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
        {point && (
          <output style={{ left: "clamp(0px," + point[0] / 6 + "%,max(0px, 100% - 152px))" }}>
            {rows[i].label || rows[i].date}
            <MoneyText value={vals[i]} />
          </output>
        )}
      </div>
      <header>
        <small>{rows[0].label || rows[0].date}</small>
        <small>{rows.at(-1)?.label || rows.at(-1)?.date}</small>
      </header>
    </>
  )
}
