import { expect, it } from "vitest"
import { catalog } from "./catalog"
import { modules } from "./modules"

it("按需加载入口与工具目录一一对应，不混入主页面或共享功能", () => {
  const expected = catalog.map(({ key }) => `../features/${key}/index.ts`)
  expect(Object.keys(modules).sort()).toEqual(expected.sort())
})
