// Fixed-point inputs only. Never multiply a parsed decimal fraction in JS.
export function units(text: string, digits: number): number | undefined {
  const raw = text.trim()
  const [whole, fraction = ""] = raw.split(".")
  if (!/^\d+(?:\.\d+)?$/.test(raw) || fraction.length > digits) return
  const n = Number(whole + fraction.padEnd(digits, "0"))
  return Number.isSafeInteger(n) ? n : undefined
}

export function scaled(n: number, digits = 8): string {
  const text = String(n).padStart(digits + 1, "0")
  const dec = text.slice(-digits).replace(/0+$/, "")
  return text.slice(0, -digits) + (dec ? "." + dec : "")
}

export function converted(n: number | undefined, factor: number | undefined, divisor: bigint) {
  if (!n || !factor || !Number.isSafeInteger(n) || !Number.isSafeInteger(factor)) return
  const cents = Number((BigInt(n) * BigInt(factor) + divisor / 2n) / divisor)
  return cents > 0 && Number.isSafeInteger(cents) ? cents : undefined
}
