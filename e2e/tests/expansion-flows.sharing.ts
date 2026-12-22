import { expect, type Page } from "@playwright/test"
import { checkBalance, create, ledgerRow, read, test } from "./expansion-flows.fixture"

async function receive(page: Page, path: string, name: string, amount: string, left: string) {
  await page.getByRole("button", { name: `记录${name}的回款` }).click()
  const dialog = page.getByRole("dialog", { name: "记录回款" })
  const input = dialog.getByLabel("本次到账（元）", { exact: true })
  const review = dialog.getByRole("button", { name: "核对回款" })
  await expect(dialog.getByRole("combobox", { name: "收款账户" })).toContainText("日用卡")
  await input.fill("0.34")
  await expect(dialog.getByText(/请输入不超过待收金额/)).toBeVisible()
  await expect(review).toBeDisabled()
  await input.fill(amount)
  await review.click()
  const confirm = page.getByRole("dialog", { name: "确认已到账" })
  await expect(confirm).toContainText(`日用卡 收到 ¥${amount}，入账后剩余 ¥${left}`)
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`/api/v1/${path}/receive`)),
    confirm.getByRole("button", { name: "确认到账并入账" }).click(),
  ])
  expect(response.status()).toBe(200)
  await expect(confirm).toBeHidden()
  return response
}

test("P2 三人均分 100 分，分次回款与同键重放只冲减实际到账金额", async ({ page, book }) => {
  const { account, today } = book
  const bill = await create(page, "transactions", {
    account_id: account, occurred_on: today, type: "expense", amount_cents: 100, remark: "三人拼单",
  })
  const path = `transactions/${bill.id}/sharing`
  await page.goto("/#/ledger")
  await page.getByRole("button", { name: `交易操作 编号 ${bill.id}`, exact: true }).click()
  await page.getByRole("menuitem", { name: "报销与 AA 分摊" }).click()
  await expect(page).toHaveURL(`/#/tools/sharing?tx=${bill.id}`)
  const main = page.getByRole("main")
  await main.getByRole("button", { name: "AA 均分" }).click()
  await main.getByRole("textbox", { name: "付款方 1", exact: true }).fill("小满")
  await main.getByRole("button", { name: "添加付款方" }).click()
  await main.getByRole("textbox", { name: "付款方 2", exact: true }).fill("小雪")
  await expect(main.getByText("本人承担 ¥0.34")).toBeVisible()
  await expect(main.getByText("应收合计 ¥0.66")).toBeVisible()
  await main.getByRole("button", { name: "保存计划" }).click()
  const progress = main.getByRole("progressbar", { name: "收款进度" })
  await expect(progress).toHaveAttribute("aria-valuenow", "0")
  await checkBalance(page, account, 9900)
  expect(await read(page, path)).toMatchObject({
    basis_cents: 100, self_cents: 34, plan: {
      mode: "equal", expected_cents: 66, received_cents: 0, remaining_cents: 66,
      participants: [{ name: "小满", amount_cents: 33 }, { name: "小雪", amount_cents: 33 }],
    },
  })

  const first = await receive(page, path, "小满", "0.13", "0.20")
  await expect(main.getByText("部分到账")).toBeVisible()
  await expect(main.getByText("¥0.53", { exact: true })).toBeVisible()
  await expect(main.getByText("待收 ¥0.20")).toBeVisible()
  // 用首次 UI 提交的原幂等键和旧版本重放，模拟成功响应丢失后的原样重试。
  const key = await first.request().headerValue("Idempotency-Key")
  expect(key).toBeTruthy()
  const replay = await page.request.post(`/api/v1/${path}/receive`, {
    headers: { "Idempotency-Key": key! }, data: first.request().postDataJSON(),
  })
  expect(replay.status()).toBe(200)
  expect(await replay.json()).toEqual(await first.json())
  expect(await read(page, "transactions")).toMatchObject({ total: 2, income_cents: 0, expense_cents: 87 })
  await checkBalance(page, account, 9913)

  await receive(page, path, "小满", "0.20", "0.00")
  await expect(main.getByText("已收齐")).toHaveCount(1)
  await expect(progress).toHaveAttribute("aria-valuenow", "50")
  await receive(page, path, "小雪", "0.33", "0.00")
  await expect(main.getByText("已结清")).toBeVisible()
  await expect(progress).toHaveAttribute("aria-valuenow", "100")
  await expect(main.getByText("到账记录 · 3 笔")).toBeVisible()
  await expect(main.getByRole("button", { name: /记录.*的回款/ })).toHaveCount(0)
  expect(await read(page, path)).toMatchObject({
    self_cents: 34, other_refunded_cents: 0,
    plan: { expected_cents: 66, received_cents: 66, remaining_cents: 0 },
  })
  await main.getByRole("link", { name: "返回明细" }).click()
  await expect(ledgerRow(page, bill.remark).getByText("已退 ¥0.66")).toBeVisible()
  expect(await read(page, "transactions")).toMatchObject({
    total: 4, income_cents: 0, expense_cents: 34,
    items: [
      ...[33, 20, 13].map((amount_cents) => ({ refund_of_id: bill.id, amount_cents })),
      { id: bill.id, refunded_cents: 66, amount_cents: 100 },
    ],
  })
  await checkBalance(page, account, 9966)
})
