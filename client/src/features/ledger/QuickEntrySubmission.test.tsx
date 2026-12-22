// @vitest-environment jsdom
import { expect, it, vi } from "vitest"
import { render, fireEvent, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { QueryClientProvider } from "@tanstack/react-query"
import { client, todayISO } from "@/core"
import { ConfirmProvider } from "@/components/ui"
import { Quick } from "./index"
import "@/test/coreUi"

it("AI 无效响应保留手填金额和备注", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("quick-entry")
          ? { draft: { amount_cents: 0 } }
          : { items: [{ id: 1, name: "默认", icon: "utensils", type: "expense" }] },
      ),
    ),
  )
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <Quick close={vi.fn()} />
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const input = await screen.findByPlaceholderText("0.00")
  const note = screen.getByLabelText("备注")
  fireEvent.change(input, { target: { value: "31.09" } })
  fireEvent.change(note, { target: { value: "手填" } })
  fireEvent.click(screen.getByText("AI 一句话 / 小票识别"))
  fireEvent.change(screen.getByPlaceholderText("例如：昨天午饭 28 元"), { target: { value: "午饭" } })
  fireEvent.click(screen.getByRole("button", { name: "识别" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "识别" })).toBeTruthy())
  expect((input as HTMLInputElement).value).toBe("31.09")
  expect((note as HTMLInputElement).value).toBe("手填")
})

it("快记支持算式金额、整数分、去重提交键与标签", async () => {
  const close = vi.fn()
  const fetch = vi.fn(async (url: string, _init: RequestInit) =>
    Response.json(
      url.endsWith("transactions")
        ? { id: 7 }
        : url.includes("tags")
          ? { items: [{ id: 1, name: "早饭" }] }
          : { items: [{ id: 4, name: "默认", icon: "wallet", type: "expense" }] },
    ),
  )
  vi.stubGlobal("fetch", fetch)
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <Quick close={close} />
        </ConfirmProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const amount = await screen.findByPlaceholderText("0.00")
  fireEvent.change(amount, { target: { value: "12.5+28" } })
  expect(screen.getByText("= ¥40.50")).toBeTruthy()
  fireEvent.click(screen.getByText("#早饭"))
  fireEvent.click(screen.getByRole("button", { name: "保存" }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  const [, init] = fetch.mock.calls.find(([url]) => url.endsWith("transactions"))!
  expect(JSON.parse(String(init.body))).toEqual({
    type: "expense",
    amount_cents: 4050,
    account_id: 4,
    to_account_id: null,
    category_id: 4,
    tags: ["早饭"],
    occurred_on: todayISO(),
    remark: "",
    exclude_from_stats: false,
  })
  expect(new Headers(init.headers).get("Idempotency-Key")).toBeTruthy()
})
