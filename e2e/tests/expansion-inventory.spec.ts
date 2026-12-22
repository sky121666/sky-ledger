import { expect, type Page } from "@playwright/test"
import { create, test } from "./expansion-flows.fixture"

async function seedItem(page: Page, book: string, name: string, color: number[]) {
  const headers = { "X-Book-ID": book }
  const created = await page.request.post("/api/v1/inventory/items", {
    headers, data: { name, category: "日用品", unit: "件", is_medicine: false },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  expect(id).toBeGreaterThan(0)
  const image = await page.evaluate((rgb) => {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 3
    const context = canvas.getContext("2d")!
    context.fillStyle = `rgb(${rgb.join(",")})`
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/png").split(",")[1]
  }, color)
  const path = `/api/v1/inventory/items/${id}/image`
  const uploaded = await page.request.put(path, {
    headers, data: { image_base64: image, mime_type: "image/png" },
  })
  expect(uploaded.status()).toBe(200)
  return { id, book, name, image, path, color }
}

async function openInventory(page: Page, item: Awaited<ReturnType<typeof seedItem>>) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname === item.path),
    page.goto("/#/inventory"),
  ])
  expect(response.status()).toBe(200)
  expect.soft(await response.headerValue("Cache-Control"), "库存原图禁止浏览器跨账本复用").toBe("private, no-store")
  expect.soft(await response.request().headerValue("X-Book-ID"), `${item.name}的图片请求所属账本`).toBe(item.book)
  expect.soft((await response.body()).toString("base64"), `${item.name}的图片响应`).toBe(item.image)
  const thumbnail = page.getByRole("img", { name: item.name, exact: true })
  await expect(thumbnail).toBeVisible()
  const pixels = await thumbnail.evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const canvas = document.createElement("canvas")
    const context = canvas.getContext("2d")!
    context.drawImage(img, 0, 0)
    return Array.from(context.getImageData(1, 1, 1, 1).data)
  })
  expect.soft(pixels, `${item.name}的实际缩略图`).toEqual([...item.color, 255])
}

test("多账本 · 同编号库存物品切换账本后，图片请求、响应与缩略图各自独立", async ({ page }) => {
  await create(page, "auth/init", { username: "Sky", password: "Secret12345" })
  const family = await create(page, "books", { name: "家庭日常", kind: "family" })
  const primary = await seedItem(page, "main", "红色茶杯", [240, 40, 50])
  const other = await seedItem(page, family.id, "蓝色茶杯", [8, 70, 216])
  expect(other.id).toBe(primary.id)
  expect(other.image).not.toBe(primary.image)

  await page.goto("/#/tools/books")
  const toFamily = page.getByRole("button", { name: "切换到家庭日常", exact: true })
  const toPrimary = page.getByRole("button", { name: "切换到主账本", exact: true })
  await toFamily.click()
  await expect(toPrimary).toBeEnabled()
  await openInventory(page, other)
  await page.goto("/#/tools/books")
  await toPrimary.click()
  await expect(toFamily).toBeEnabled()
  await openInventory(page, primary)
})
