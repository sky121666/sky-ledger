import { useState } from "react"
import { formatBlockMoney, QuickInputBar } from "@/components/blocks"
import { cents, useApp } from "@/core"

function predict(text: string, hidden: boolean) {
  const match = text.match(/(?:^|[^\d.])(\d+(?:\.\d{1,2})?)(?![\d.])/)
  if (!match) return []
  let amount_cents: number
  try {
    amount_cents = cents(match[1])
  } catch {
    return []
  }
  const income = /收入|工资|奖金|到账|收款|入账|[+＋]\s*\d/.test(text)
  return [
    { label: income ? "收入" : "支出" },
    { label: formatBlockMoney(amount_cents, { hidden }), tone: "accent" as const },
  ]
}

export function WorkspaceQuickBar() {
  const { quick, prefs } = useApp()
  const [text, setText] = useState("")
  return (
    <QuickInputBar
      className="mb-3"
      ariaLabel="快速记账输入"
      placeholder="输入一笔消费，例如「午餐 38」，回车记账"
      submitLabel="快速记账"
      value={text}
      onChange={setText}
      predictions={predict(text, prefs.hide_amounts)}
      onSubmit={(trimmed) => {
        quick(trimmed)
        setText("")
      }}
    />
  )
}
