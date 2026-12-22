import { invalidateDomainQueries, notify, run } from "@/core"
import { api, request } from "@/platform/bridge"
import type { RecurringItem } from "@/types/api"

export interface ResumeItem {
  occurred_on: string
  amount_cents: number
  possible_duplicate: boolean
}

export interface ResumePreview extends Pick<RecurringItem, "name" | "type" | "account_id"> {
  to_account_id: number | null
  preview_token: string
  next_run_on: string
  items: ResumeItem[]
  page: number
  page_size: number
  total: number
}

export function pauseRecurring(id: number) {
  return run(async () => {
    await api(`recurring/${id}`, "PUT", { auto_enabled: false })
    return "已暂停自动记账"
  }, undefined, "recurring")
}

// 缺少执行日的旧规则可能已默认启用，不能请求仅供已暂停规则使用的补记预览。
export function scheduleRecurring(id: number) {
  return run(async () => {
    const rule = await api(`recurring/${id}`, "PUT", { auto_enabled: true }) as RecurringItem
    return `将从 ${rule.next_run_on} 开始自动记账`
  }, undefined, "recurring")
}

export async function previewRecurringResume(id: number, page: number): Promise<ResumePreview> {
  // A cached offline snapshot cannot confirm the latest posting or duplicate status.
  const response = await request(`recurring/${id}/resume-preview?page=${page}`)
  return response.json()
}

export async function resumeRecurring(id: number, token: string, dates: string[]) {
  const result = (await api(`recurring/${id}/resume`, "POST", {
    preview_token: token,
    dates,
  })) as { executed: number; next_run_on: string }
  notify(result.executed ? `已恢复自动记账，补记 ${result.executed} 笔` : `将从 ${result.next_run_on} 开始自动记账`)
  await invalidateDomainQueries("recurring")
}
