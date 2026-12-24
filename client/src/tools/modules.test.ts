// @vitest-environment jsdom
import { expect, it } from "vitest"
import * as books from "@/features/books"
import * as rules from "@/features/rules"
import { catalog, tools } from "./catalog"
import { modules } from "./modules"

it("按需加载入口与去重后的功能模块一一对应，不混入主页面或共享功能", () => {
  const toolEntries = new Set(["analytics", "books", "ledger", "liabilities", "rules"])
  const features = new Set(catalog.map(item => "feature" in item ? item.feature : item.key))
  const expected = [...features].map(feature => `../features/${feature}/${toolEntries.has(feature) ? "tool" : "index"}.ts`)
  expect(Object.keys(modules).sort()).toEqual(expected.sort())
  expect(tools.map(({ key }) => key)).toEqual(catalog.map(({ key }) => key))
})

it.each([["books", books], ["rules", rules]] as const)("%s 仅从独立的工具入口加载页面", async (key, shared) => {
  expect(shared).not.toHaveProperty("Tool")
  const tool = tools.find(item => item.key === key)!
  expect(tool.load).toBe(modules[`../features/${key}/tool.ts`])
  expect((await tool.load()).Tool).toBeTypeOf("function")
})
