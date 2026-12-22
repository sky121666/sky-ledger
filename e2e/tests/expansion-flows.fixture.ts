import { expect, type Page } from "@playwright/test"
import { startLedger, test as base, todayLocalISO } from "./ledgerServer"

export async function read(page: Page, path: string) {
  const response = await page.request.get(`/api/v1/${path}`)
  expect(response.status(), `GET ${path}`).toBe(200)
  return response.json()
}

export async function create(page: Page, path: string, data: object) {
  const response = await page.request.post(`/api/v1/${path}`, { data })
  expect(response.status(), `POST ${path}`).toBe(201)
  return response.json()
}

export async function put(page: Page, path: string, data: object) {
  const response = await page.request.put(`/api/v1/${path}`, { data })
  expect(response.status(), `PUT ${path}`).toBe(200)
  return response.json()
}

type Book = {
  account: number
  today: string
  month: string
  year: string
  category: (name: string) => number
}

export const test = base.extend<{ book: Book }>({
  baseURL: async ({ serverDir }, use) => {
    const server = await startLedger(serverDir)
    try {
      await use(server.baseUrl)
    } finally {
      await server.stop()
    }
  },
  book: async ({ page, baseURL }, use) => {
    // 每条用例使用独立账本。查账只能走本地解析，远端备份只允许读取本地配置。
    const blocked: string[] = []
    await page.route("**/*", (route) => {
      const request = route.request()
      const { protocol, origin, pathname } = new URL(request.url())
      const localQuery = pathname === "/api/v1/ai/insight-intent" && request.method() === "POST"
        && request.postDataJSON()?.use_ai === false
      if ((/^https?:$/.test(protocol) && origin !== baseURL)
        || (!localQuery && request.method() !== "GET" && /^\/api\/v1\/(ai|backup\/remote)\//.test(pathname))) {
        blocked.push(`${request.method()} ${pathname}`)
        return route.abort()
      }
      return route.continue()
    })
    await create(page, "auth/init", { username: "Sky", password: "Secret12345" })
    const bank = await create(page, "accounts", { name: "日用卡", type: "bank", initial_balance_cents: 10000 })
    const { items }: { items: { id: number; name: string }[] } = await read(page, "categories")
    const today = todayLocalISO()
    await use({
      account: bank.id, today, month: today.slice(0, 7), year: today.slice(0, 4),
      category(name) {
        const found = items.find((item) => item.name === name)
        if (!found) throw new Error(`账本缺少分类 ${name}`)
        return found.id
      },
    })
    expect(blocked, "不应发起外联、AI 或远端备份操作").toEqual([])
  },
})

export function ledgerRow(page: Page, remark: string) {
  return page.getByRole("main").getByRole("button").filter({ has: page.getByText(remark, { exact: true }) })
}

export async function checkBalance(page: Page, account: number, balance: number) {
  expect(await read(page, "accounts")).toMatchObject({ items: [{ id: account, balance_cents: balance }] })
}
