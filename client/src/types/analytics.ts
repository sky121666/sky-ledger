export interface NetWorthPoint {
  label: string
  assets_cents: number
  liabilities_cents: number
  net_assets_cents: number
}

export interface NetWorthHistoryResponse {
  period: "month" | "year" | "custom"
  value: string
  start_net_cents: number
  end_net_cents: number
  change_cents: number
  items: NetWorthPoint[]
}

export interface TagRank {
  tag: string
  amount_cents: number
  percent: number
  tx_count: number
}

export interface TagBreakdown {
  total_cents: number
  items: TagRank[]
}

export interface CategoryTrendPoint {
  month: string
  amount_cents: number
  tx_count: number
}

export interface CategoryTrendResponse {
  category_id: number | null
  name: string
  icon: string
  category_color?: string
  type: "expense" | "income"
  months: number
  end_month: string
  total_cents: number
  avg_cents: number
  items: CategoryTrendPoint[]
}
