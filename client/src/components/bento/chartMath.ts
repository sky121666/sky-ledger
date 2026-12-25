import { arc, area, curveMonotoneX, line, pie, type PieArcDatum } from "d3-shape"
import type { TrendPoint } from "@/types/api"

export type Field = "expense_cents" | "income_cents" | "balance_cents"
export type Series = { field: Field; name: string; color: string }

function domain(values: number[], auto: boolean) {
  let low = auto && values.length ? values[0] : 0
  let high = low
  for (const v of values) {
    low = Math.min(low, v)
    high = Math.max(high, v)
  }
  if (low === high) {
    if (auto) low -= 2
    high += auto ? 2 : 3
  }
  const target = Math.max(1, (high - low) / 3)
  const unit = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 2.5, 5, 10].map(n => Math.ceil(n * unit))
    .reduce((a, b) => Math.abs(a - target) < Math.abs(b - target) ? a : b)
  if (!auto) {
    low = Math.floor(low / step) * step
    high = Math.ceil(high / step) * step
  }
  const ticks = [low]
  for (let v = (Math.floor(low / step) + 1) * step; v < high; v += step) {
    if (Math.min(v - low, high - v) >= step / 2) ticks.push(v)
  }
  ticks.push(high)
  return { low, high, ticks }
}

function paths(values: number[], x: (i: number) => number, y: (v: number) => number, base: number) {
  const pos = (_: number, i: number) => x(i)
  return {
    fill: area<number>().curve(curveMonotoneX).x(pos).y0(base).y1(y)(values) ?? "",
    stroke: line<number>().curve(curveMonotoneX).x(pos).y(y)(values) ?? "",
  }
}

export function sparkPaths(values: number[], width: number) {
  const { low, high } = domain(values, false)
  return paths(values, i => width * i / Math.max(1, values.length - 1),
    v => 2 + 33 * (high - v) / (high - low), 36)
}

export function heroSparkLayout(values: number[], width: number, height: number) {
  const { low, high } = domain(values, true)
  const right = Math.max(12, width - 10)
  const base = Math.max(12, height - 3)
  const top = 9
  const bottom = Math.max(top + 2, height - 6)
  const x = (i: number) => 2 + (right - 2) * i / Math.max(1, values.length - 1)
  const y = (v: number) => top + (bottom - top) * (high - v) / (high - low)
  const last = Math.max(0, values.length - 1)
  return { ...paths(values, x, y, base), endX: x(last), endY: y(values[last] ?? 0), base, right }
}

function xTicks(labels: string[], x: (i: number) => number, width: number, gap: number) {
  const result: { label: string; x: number }[] = []
  let edge = width
  for (let i = labels.length - 1; i >= 0; i--) {
    const label = labels[i].replace(/^\d{4}-(\d{2}-\d{2})$/, "$1")
    const half = Array.from(label).reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 6 : 3.5), 0)
    const center = Math.min(width - half, Math.max(half, x(i)))
    if (label && center + half <= edge && center - half >= 0) {
      result.push({ label, x: center })
      edge = center - half - gap
    }
  }
  return result.reverse()
}

export function trendLayout(rows: TrendPoint[], series: Series[], width: number, height: number, auto = false) {
  const count = rows.length
  const grouped = series.length === 2
  const labels = rows.map(r => r.label || r.date || "")
  const values = series.map(s => rows.map(r => Number(r[s.field] ?? 0)))
  const { low, high, ticks } = domain(values.flat(), auto)
  const left = 54, right = Math.max(left + 17, width - 12)
  const bottom = Math.max(9, height - (count === 1 && !grouped ? 10 : 30))
  const y = (v: number) => 8 + (bottom - 8) * (high - v) / (high - low)
  const span = right - left - 16
  const stride = span / Math.max(1, grouped ? count : count - 1)
  const first = count === 1 ? (left + right) / 2 : left + 8 + (grouped ? stride / 2 : 0)
  const x = (i: number) => first + i * stride
  const indexAt = (px: number) => Math.max(0, Math.min(count - 1, Math.round((px - first) / stride)))
  const gap = Math.min(3, stride * 0.1)
  const barWidth = Math.min(14, (stride * 0.8 - gap) / 2)
  const bars = grouped ? values.flatMap((vs, j) => vs.map((v, i) => ({
    x: x(i) + (j ? gap / 2 : -gap / 2 - barWidth), y: y(Math.max(0, v)),
    width: barWidth, height: Math.abs(y(v) - y(0)), fill: series[j].color,
  }))) : []
  const means = values.flatMap((vs, j) => {
    const mean = vs.reduce((a, b) => a + b, 0) / Math.max(1, count)
    return count >= 2 && mean > 0 ? [{ y: y(mean), color: series[j].color }] : []
  })
  return {
    left, right, bottom, x, y, stride, indexAt, values, labels, bars, means, ticks,
    dates: count === 1 && !grouped ? [] : xTicks(labels, x, width, grouped ? 28 : 32),
    curve: grouped ? null : paths(values[0], x, y, y(auto ? low : 0)),
  }
}

export function donutPaths<T extends { value: number }>(data: T[], radius: number) {
  const sectors = pie<T>().sort(null).value(d => d.value).padAngle(data.length > 1 ? Math.PI / 60 : 0)
    .startAngle(Math.PI / 2).endAngle(-3 * Math.PI / 2)(data)
  const shape = arc<PieArcDatum<T>>().innerRadius(radius * 0.68).outerRadius(radius * 0.92).cornerRadius(6)
  return sectors.map(s => ({ d: shape(s) ?? "", center: shape.centroid(s) }))
}
