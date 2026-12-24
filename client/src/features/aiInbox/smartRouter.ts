import { formatBlockMoney } from "@/components/blocks"
import { cents } from "@/core"
import type { SmartIntent } from "./types"

const medicine = /布洛芬|蒙脱石散|感冒灵|退烧药|阿莫西林|连花清瘟|创可贴|碘伏|维生素|叶黄素|褪黑素|药箱|常备药|[\u4e00-\u9fa5]{2,12}(?:胶囊|颗粒|口服液|滴眼液|软膏|喷雾|药片)/
const stock = /(?:^|\s)(?:入库|补货|囤货)\s*/
const price = /[¥￥]\s*(\d+(?:\.\d{1,2})?)(?![\d.])|(?<![\d.])(\d+(?:\.\d{1,2})?)\s*[元块]/
const number = /(?<![\d.])(\d+(?:\.\d{1,2})?)(?![\d.])/
const quantity = /(\d+(?:\.\d+)?)\s*(盒|瓶|板|袋|包|支|件|罐|桶|片)/
const expiry = /(20\d{2})[-年/.](\d{1,2})(?:[-月/.](\d{1,2}))?[月日号]?(?!\d)/
const lending = [
  ["borrowed", /([^\s\d¥￥元块,，]{1,20})\s*借我\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)(?![\d.])/],
  ["borrowed", /(?:向|跟)\s*([^\s\d¥￥元块,，]{1,20})\s*借(?:了|入)?\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)(?![\d.])/],
  ["lent", /借给\s*([^\s\d¥￥元块,，]{1,20})\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)(?![\d.])/],
  ["lent", /(?:^|\s)借([^\s\d¥￥元块给向跟,，]{1,16})\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)(?![\d.])/],
] as const

function money(value?: string) {
  try { return value ? cents(value) : 0 } catch { return 0 }
}

function expiryDate(match: RegExpMatchArray | null) {
  if (!match) return ""
  const [, year, month, day] = match
  const last = new Date(Date.UTC(+year, +month, 0)).getUTCDate()
  if (+month < 1 || +month > 12 || (day && (+day < 1 || +day > last))) return ""
  return [year, month.padStart(2, "0"), (day || String(last)).padStart(2, "0")].join("-")
}

function clean(value: string) {
  return value.replace(/^[\s,，]*(?:购买|买了?|花了?)?/, "").replace(/[\s,，]+/g, " ").trim()
}

export function parseSmartIntent(input: string, _today: string): SmartIntent | null {
  const raw = input.trim()
  for (const [direction, pattern] of lending) {
    const match = raw.match(pattern)
    if (match && money(match[2])) return { kind: "lending", raw, direction, counterparty: match[1], amountCents: money(match[2]) }
  }
  const plan = raw.match(/分\s*(\d{1,2})\s*期/)
  if (plan && +plan[1] >= 2 && +plan[1] <= 60) {
    const periods = +plan[1]
    const rest = raw.replace(plan[0], " ")
    const amount = rest.match(price) || [...rest.matchAll(new RegExp(number, "g"))].at(-1)
    const totalCents = money(amount?.[1] || amount?.[2])
    if (amount && totalCents) {
      const name = clean((rest.slice(0, amount.index) + " " + rest.slice((amount.index ?? 0) + amount[0].length)).replace(/总价|总计|合计|共计|花了?|[¥￥元块]/g, "")) || "分期消费"
      return { kind: "installment", raw, name, periods, totalCents, installmentCents: Math.ceil(totalCents / periods) }
    }
  }
  const isMedicine = medicine.test(raw)
  if (isMedicine || stock.test(raw)) {
    const date = raw.match(expiry)
    const rest = raw.replace(expiry, " ")
    const count = rest.match(quantity)
    const product = rest.replace(quantity, " ")
    const cost = product.match(price)
    const name = clean(product.replace(stock, "").replace(price, "").replace(/药箱|常备药|有效期至?|效期|过期|到期|花了?|共计|[：:]/g, ""))
    const qty = Number(count?.[1])
    return {
      kind: "inventory", raw, name: name || (isMedicine ? "常备药" : "物品"), isMedicine,
      qty: Number.isFinite(qty) && qty > 0 ? qty : 1, unit: count?.[2] || (isMedicine ? "盒" : "件"),
      expiresOn: expiryDate(date), expenseCents: money(cost?.[1] || cost?.[2]),
    }
  }
  const explicitPrice = /[¥￥元块]/.test(raw) && !/多少|几笔|[?？]/.test(raw)
  if (!explicitPrice && (/[?？]$/.test(raw) || /多少|几笔|总共|总计|汇总|花了多少|开销|消费情况|收支情况/.test(raw)
    || /^(?:查一下|查一查|查询|查账|问一下|统计一下|看看)\s*\S+/.test(raw))) {
    return { kind: "ask", raw, question: raw.replace(/^(?:查一下|查一查|查询|查账|问一下)\s*/, "").trim() || raw }
  }
  const reimburse = /垫付|待报销|可报销/.test(raw)
  const split = reimburse || /\bAA\b|平摊|均摊/i.test(raw)
  const amount = (split && raw.match(price)) || raw.match(number)
  if (!amount) return null
  const amountCents = money(amount[1] || amount[2])
  if (!amountCents) return null
  if (split) {
    return { kind: "aa_expense", raw, tag: reimburse ? "待报销" : "AA", amountCents }
  }
  return { kind: "transaction", raw, income: /收入|工资|奖金|到账|收款|入账|[+＋]\s*\d/.test(raw), amountCents }
}

export function predictSmartChips(intent: SmartIntent | null, hidden: boolean) {
  const accent = (label: string) => ({ label, tone: "accent" as const })
  const fmt = (value: number) => formatBlockMoney(value, { hidden })
  if (!intent) return []
  switch (intent.kind) {
    case "ask": return [accent("AI 查账"), { label: "回车速答" }]
    case "lending":
      return [accent(`${intent.direction === "lent" ? "借出" : "借入"} · ${intent.counterparty}`), accent(fmt(intent.amountCents))]
    case "installment":
      return [accent(`分期 ${intent.periods} 期 · 约 ${fmt(intent.installmentCents)}/期`), accent(fmt(intent.totalCents))]
    case "inventory":
      return [
        accent(`${intent.isMedicine ? "药箱" : "入库"} · ${intent.qty}${intent.unit}`),
        ...(intent.expenseCents ? [accent(`记支出 ${fmt(intent.expenseCents)}`)]
          : intent.expiresOn ? [{ label: `效期 ${intent.expiresOn}` }] : []),
      ]
    case "aa_expense":
      return [accent(`支出 · #${intent.tag}`), accent(fmt(intent.amountCents))]
    case "transaction":
      return [{ label: intent.income ? "收入" : "支出" }, accent(fmt(intent.amountCents))]
  }
}

export function buildIntentUrl(intent: SmartIntent): string | null {
  switch (intent.kind) {
    case "lending":
      return "/tools/lendings?" + new URLSearchParams({
        intent: "lending", direction: intent.direction, counterparty: intent.counterparty, amount_cents: String(intent.amountCents),
      })
    case "installment":
      return "/tools/installments?" + new URLSearchParams({
        intent: "plan", name: intent.name, total_cents: String(intent.totalCents),
        periods: String(intent.periods), installment_cents: String(intent.installmentCents),
      })
    case "inventory":
      return "/inventory?" + new URLSearchParams({
        intent: "create", name: intent.name, is_medicine: intent.isMedicine ? "1" : "0", qty: String(intent.qty),
        unit: intent.unit, category: intent.isMedicine ? "常备药" : "", expires_on: intent.expiresOn,
        expense_cents: String(intent.expenseCents),
      })
    default: return null
  }
}
