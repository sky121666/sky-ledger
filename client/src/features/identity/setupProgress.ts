import { z } from "zod"
import { evalMoneyCents, formatMoney, makeIdempotencyKey, monthISO } from "@/core"
import { api, server } from "@/platform/bridge"
import type { AccountType, Preferences } from "@/types/api"

const progressSchema = z.object({
  key: z.string().min(1),
  account: z.object({
    name: z.string().min(1),
    type: z.enum(["bank", "cash", "credit", "wallet", "investment"]),
    icon: z.string(),
    initial_balance_cents: z.int(),
  }),
  title: z.string(),
  budget: z.object({ month: z.string(), limit_cents: z.int().nonnegative() }),
  stage: z.enum(["account", "title", "budget"]),
})
export type SetupProgress = z.infer<typeof progressSchema>

const storageKey = () => "sky_setup_request_v1:" + server()

export function readProgress(): SetupProgress | null {
  try {
    const raw = sessionStorage.getItem(storageKey())
    return raw ? progressSchema.parse(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function clearProgress() {
  sessionStorage.removeItem(storageKey())
}

export function startSetup(name: string, type: AccountType, balance: string, budget: string, title: string): SetupProgress {
  name = name.trim()
  if (!name) throw Error("请输入账户名称")
  const initial = evalMoneyCents(balance || "0")
  if (type === "credit" && initial < 0) throw Error("负债账户初始欠款不能为负数")
  const limit = budget.trim() ? evalMoneyCents(budget) : 0
  if (limit < 0) throw Error("月度预算不能为负数")
  return progressSchema.parse({
    key: makeIdempotencyKey(),
    account: { name, type, icon: type === "cash" ? "banknote" : "landmark", initial_balance_cents: initial },
    title,
    budget: { month: monthISO(), limit_cents: limit },
    stage: "account",
  })
}

export async function continueSetup(progress: SetupProgress, update: (next: SetupProgress) => void, defer = false) {
  function checkpoint(next: SetupProgress) {
    // Persist the key and exact request before the first write. A refresh
    // between server commit and response can then only replay that request.
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify(next))
    } catch {
      throw Error("无法保存建账进度，请释放浏览器存储空间后重试")
    }
    update(next)
    progress = next
  }

  const { account, key, budget } = progress
  if (progress.stage === "account") {
    checkpoint(progress)
    const result = await api("accounts", "POST", account, key)
    if (!Number.isSafeInteger(result?.id) || result.id <= 0) throw Error("未收到有效账户信息")
    checkpoint({ ...progress, stage: progress.title ? "title" : "budget" })
  }
  const lines = [`已创建账户「${account.name}」`]
  if (progress.stage === "title") {
    if (!defer) {
      const current = (await api("auth/preferences")) as Preferences
      await api("auth/preferences", "PUT", { ...current, brand_title: progress.title })
    }
    checkpoint({ ...progress, title: defer ? "" : progress.title, stage: "budget" })
    defer = false
  }
  if (progress.title) lines.push(`账本名称已改为「${progress.title}」`)
  if (budget.limit_cents > 0 && !defer) {
    await api("budgets/monthly", "PUT", budget)
    lines.push(`已设置 ${budget.month} 预算 ${formatMoney(budget.limit_cents)}`)
  } else {
    lines.push("可稍后在预算页查看或设置本月预算")
  }
  return lines
}
