export interface SankeyInputNode {
  id: string
  label: string
  color?: string
}

export interface SankeyInputLink {
  sourceId: string
  targetId: string
  valueCents: number
  color?: string
}

export interface SankeyComputedNode extends SankeyInputNode {
  side: "source" | "target"
  valueCents: number
  sharePct: number
  color: string
  x: number
  y: number
  w: number
  h: number
}

export interface SankeyComputedLink extends SankeyInputLink {
  id: string
  label: string
  sharePct: number
  color: string
  path: string
}

export interface SankeyLayout {
  sources: SankeyComputedNode[]
  targets: SankeyComputedNode[]
  links: SankeyComputedLink[]
  totalCents: number
}

const palette = ["var(--accent)", "var(--income)", "var(--warn)", "var(--muted)"]

// Reserve a minimum for tiny flows, then distribute the rest in proportion to value.
function heights(values: number[], budget: number, minimum: number) {
  if (!values.length) return []
  const floor = Math.min(minimum, budget / values.length)
  let weight = values.reduce((sum, value) => sum + value, 0)
  let available = budget
  for (const value of [...values].sort((a, b) => a - b)) {
    if (weight <= 0 || value * available / weight >= floor) break
    available -= floor
    weight -= value
  }
  return values.map(value => Math.max(floor, weight > 0 ? value * available / weight : 0))
}

function position(
  entries: readonly SankeyInputNode[], side: SankeyComputedNode["side"],
  links: SankeyInputLink[], total: number,
) {
  const groups = new Map<string, number[]>()
  links.forEach((link, index) => {
    const id = side === "source" ? link.sourceId : link.targetId
    const group = groups.get(id) ?? []
    group.push(index)
    groups.set(id, group)
  })
  const connected = entries.filter(entry => groups.has(entry.id))
  const values = connected.map(entry => groups.get(entry.id)!.reduce((sum, i) => sum + links[i].valueCents, 0))
  const gap = Math.min(10, 126 / Math.max(1, connected.length))
  const sizes = heights(values, 252 - gap * (connected.length - 1), 8)
  const ends: { node: SankeyComputedNode; top: number; bottom: number }[] = []
  let y = 18
  const nodes = connected.map((entry, index) => {
    const valueCents = values[index]
    const node = {
      ...entry, side, valueCents, sharePct: valueCents / total * 100,
      color: entry.color ?? palette[index % palette.length],
      x: side === "source" ? 138 : 612, y, w: 10, h: sizes[index],
    }
    const group = groups.get(entry.id)!
    const bands = heights(group.map(i => links[i].valueCents), node.h, 1)
    let top = y
    group.forEach((i, j) => {
      const bottom = top + bands[j]
      ends[i] = { node, top, bottom }
      top = bottom
    })
    y += node.h + gap
    return node
  })
  return { nodes, ends }
}

export function buildGenericSankeyLayout({ sources, targets, links }: {
  sources: readonly SankeyInputNode[]
  targets: readonly SankeyInputNode[]
  links: readonly SankeyInputLink[]
}): SankeyLayout {
  const left = new Map(sources.map(node => [node.id, node]))
  const right = new Map(targets.map(node => [node.id, node]))
  const flows = links.filter(link => left.has(link.sourceId) && right.has(link.targetId)
    && Number.isSafeInteger(link.valueCents) && link.valueCents > 0)
  const totalCents = flows.reduce((sum, link) => sum + link.valueCents, 0)
  if (!totalCents) return { sources: [], targets: [], links: [], totalCents }
  const from = position([...left.values()], "source", flows, totalCents)
  const to = position([...right.values()], "target", flows, totalCents)
  const ribbons = flows.map((link, i) => {
    const a = from.ends[i], b = to.ends[i]
    const x0 = a.node.x + a.node.w, x1 = b.node.x, mid = (x0 + x1) / 2
    return {
      ...link, id: `flow-${i}`, label: `${a.node.label} → ${b.node.label}`,
      color: link.color ?? b.node.color, sharePct: link.valueCents / totalCents * 100,
      path: `M ${x0} ${a.top} C ${mid} ${a.top}, ${mid} ${b.top}, ${x1} ${b.top} ` +
        `L ${x1} ${b.bottom} C ${mid} ${b.bottom}, ${mid} ${a.bottom}, ${x0} ${a.bottom} Z`,
    }
  })
  return { sources: from.nodes, targets: to.nodes, links: ribbons, totalCents }
}
