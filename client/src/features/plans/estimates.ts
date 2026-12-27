import type { Subscription } from "./api"

export function daysUntil(today: string, date: string) {
  return (Date.parse(date) - Date.parse(today)) / 86_400_000
}

const periodsPerYear = { weekly: 52, monthly: 12, quarterly: 4, yearly: 1 }
const order = { active: 0, paused: 1, cancelled: 2 }

export function subscriptionSummary(items: Subscription[], today?: string) {
  const sorted = [...items].sort((a, b) => order[a.status] - order[b.status] ||
    (a.status === "active" ? a.next_on.localeCompare(b.next_on) : 0))
  const active = sorted.filter((s) => s.status === "active")
  const annual = active.reduce((sum, s) => sum + s.amount_cents * periodsPerYear[s.frequency], 0)
  const monthPrefix = today?.slice(0, 7)
  const upcomingThisMonth = monthPrefix
    ? active.filter((s) => s.next_on.startsWith(monthPrefix) && s.next_on >= today!).length
    : 0
  return {
    sorted,
    annual,
    monthly: Number.isSafeInteger(annual) ? Math.round(annual / 12) : null,
    count: active.length,
    upcomingThisMonth,
  }
}
