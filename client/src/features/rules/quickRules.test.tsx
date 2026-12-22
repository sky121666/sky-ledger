// @vitest-environment jsdom
import { expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { client } from "@/core"
import { api, server, setOfflineState } from "@/platform/bridge"
import { buildScope, putSnapshot } from "@/platform/offlineStore"
import { getSyncStatus } from "@/platform/syncQueue"
import { stubOfflineDatabase } from "@/test/offlineDatabase"
import { button, fetchMock, fill, mount, sample, transaction, writes } from "@/test/quickEntry"
import type { Rule } from "./api"
import { matchCategory } from "./useCategorySuggestion"

const rule: Rule = { id: 1, type: "expense", pattern: "Cup", field: "merchant", mode: "exact", category_id: 4,
  category_name: "交通", priority: 5, enabled: true, updated_at: "2026-12-01T10:00:00Z" }

it("匹配字段和收支类型，沿用服务端顺序，禁用时跳过", () => {
  const alt: Rule = { ...rule, id: 2, field: "description", mode: "contains", pattern: "咖啡" }
  expect(matchCategory([rule, alt], "expense", "cup · 热咖啡")).toBe(rule)
  expect(matchCategory([{ ...rule, enabled: false }, alt], "expense", "cup · 热咖啡")).toBe(alt)
  expect(matchCategory([rule, alt], "expense", "咖啡 · CUP")).toBeUndefined()
  expect(matchCategory([rule, alt], "income", "cup")).toBeUndefined()
})

it("输入备注时读取规则，撤回匹配恢复默认分类，手选后不再覆盖", async () => {
  const { close } = mount({ ...sample, remark: "" })
  fetchMock.mockResolvedValueOnce(Response.json({ items: [rule] }))
  fill("备注", "Cup")
  await screen.findByText(/自动选中交通/)
  expect(button("交通").getAttribute("aria-pressed")).toBe("true")
  fill("备注", "Cups")
  expect(button("餐饮").getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(button("餐饮"))
  fill("备注", "Cup")
  expect(screen.queryByText(/自动选中/)).toBeNull()
  fireEvent.click(button("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes()[0].body).toMatchObject({ category_id: 3, amount_cents: 1850, remark: "Cup" })
  expect(writes()[0].body.use_category_rules).toBeUndefined()
})

it("连续新建可再次建议，提交软默认值，编辑保留未分类", async () => {
  client.setQueryData(["rules"], { items: [rule] })
  const { openRow } = mount({ ...sample, remark: "Cup" })
  expect(button("交通").getAttribute("aria-pressed")).toBe("true")
  fireEvent.click(button("保存并继续"))
  await screen.findByText("已记录 ¥18.50")
  expect(writes()[0].body).toMatchObject({ category_id: 4, use_category_rules: true, amount_cents: 1850 })
  fireEvent.click(button("餐饮"))
  fill("备注", "CUP")
  expect(button("餐饮").getAttribute("aria-pressed")).toBe("true")
  openRow({ ...transaction, remark: "Cup" })
  await screen.findByRole("dialog", { name: "编辑交易" })
  expect(screen.queryByText(/自动选中/)).toBeNull()
})

it.each(["bridge", "navigator"])("离线读取本账本快照，零网络请求 · %s", async (source) => {
  stubOfflineDatabase()
  await putSnapshot(buildScope(server(), 1), "rules", { items: [rule] })
  if (source === "bridge") setOfflineState(true)
  else vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
  const { close } = mount()
  fill("备注", "cup")
  await screen.findByText(/自动选中交通/)
  if (source === "bridge") {
    fireEvent.click(button("保存"))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(getSyncStatus().items[0].payload).toMatchObject({ category_id: 4, use_category_rules: true })
  }
  expect(fetchMock).not.toHaveBeenCalled()
})

it("预填显式分类即使与规则冲突也按原分类保存", async () => {
  client.setQueryData(["rules"], { items: [rule] })
  const { close } = mount({ ...sample, category_id: 3, remark: "Cup" })
  fireEvent.click(button("保存"))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(writes()[0].body.category_id).toBe(3)
  expect(writes()[0].body.use_category_rules).toBeUndefined()
})

it("在线获取的规则在断网后仍可按本账本匹配，预览明细不落盘", async () => {
  stubOfflineDatabase()
  fetchMock.mockResolvedValueOnce(Response.json({ items: [rule] }))
  await api("rules")
  fetchMock.mockResolvedValueOnce(Response.json({ items: [{ preview_token: "mock" }] }))
  await api("rules/preview")
  fetchMock.mockClear()
  setOfflineState(true)
  mount()
  fill("备注", "Cup")
  await screen.findByText(/自动选中交通/)
  expect(fetchMock).not.toHaveBeenCalled()
  fetchMock.mockRejectedValueOnce(new TypeError("disconnected"))
  await expect(api("rules/preview")).rejects.toThrow("离线")
})
