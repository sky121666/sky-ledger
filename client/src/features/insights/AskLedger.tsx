import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { Search } from "lucide-react"
import { Link } from "react-router-dom"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button, Input, Switch } from "@/components/ui"
import { useApp } from "@/core"
import { askLedger } from "./api"

const metrics = { income: "收入", expense: "净支出", balance: "收支结余" }
const matches = { all: "全部分类", category: "分类份额", keyword: "备注、标签或账户名" }

export function AskLedger() {
  const aiEnabled = useApp().prefs.ai_enabled !== false
  const [question, setQuestion] = useState("")
  const [useAI, setUseAI] = useState(false)
  const ask = useMutation({ mutationFn: askLedger, retry: false, gcTime: 0, networkMode: "always" })
  const edit = (value: string) => {
    setQuestion(value)
    ask.reset()
  }
  return (
    <BentoCard title="问账本" action={<Badge>{aiEnabled && useAI ? "本次使用 AI" : "本地解析"}</Badge>}>
      <form className="flex items-center gap-2" onSubmit={(event) => {
        event.preventDefault()
        if (!question.trim() || ask.isPending) return
        ask.mutate({ question: question.trim(), use_ai: aiEnabled && useAI })
        setUseAI(false)
      }}>
        <Input aria-label="查账问题" value={question} placeholder="上个月外卖花了多少钱？" maxLength={200}
          disabled={ask.isPending} onChange={(event) => edit(event.target.value)} />
        <Button type="submit" variant="primary" loading={ask.isPending} disabled={!question.trim()}>
          <Search size={16} aria-hidden />查账
        </Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {["上个月外卖花了多少钱？", "这个月收入多少？", "今年结余多少？"].map((item) => (
          <Button size="sm" variant="ghost" key={item} className="max-md:min-h-10" disabled={ask.isPending}
            onClick={() => edit(item)}>{item}</Button>
        ))}
      </div>
      {aiEnabled && (
        <div className="mt-2 flex items-center gap-2 text-[12.5px] leading-5 text-[var(--muted)]">
          <Switch aria-label="本次使用 AI 解析" checked={useAI} disabled={ask.isPending} onCheckedChange={setUseAI} />
          {useAI ? "将问题原文发送给已授权的默认 AI 服务商。请勿输入敏感信息，账本数据留在本地计算。" :
            "本次使用 AI 解析。默认关闭，仅查账，不会修改流水。"}
        </div>
      )}
      <div aria-live="polite">
        {ask.isError && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{ask.error.message}</p>}
        {ask.data && <QueryResult result={ask.data} />}
      </div>
    </BentoCard>
  )
}

function QueryResult({ result }: { result: Awaited<ReturnType<typeof askLedger>> }) {
  const { intent, source, answer, message } = result
  const total = answer.tx_count + answer.refund_count
  return (
    <div className="mt-4 border-t border-[var(--edge)] pt-4 text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-[var(--muted)]">{source === "ai" ? "AI 解析" : "本地解析"} · {intent.start_on} 至 {intent.end_on}</div>
          <p className="mt-1 break-words">{matches[answer.match]}{intent.keyword && `「${intent.keyword}」`} · {metrics[intent.metric]}</p>
        </div>
        <MoneyText value={answer.amount_cents} big className="max-w-full break-all" />
      </div>
      {message && <p className="mt-2 text-[var(--muted)]">{message}</p>}
      {total === 0 ? <p className="mt-3">未查到符合条件的流水，试试更短的关键词。</p> : (
        <details className="mt-3">
          <summary className="cursor-pointer font-medium">{answer.tx_count} 笔交易 · {answer.refund_count} 笔退款{total > 10 && " · 查看最近 10 条"}</summary>
          {answer.items.map((row) => (
            <Link key={row.id} to={`/tools/history?tx=${row.id}`}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-2.5 no-underline last:border-b-0">
              <span className="min-w-0 break-all">{row.occurred_on} · {row.account_name} · {row.remark || "无备注"}</span>
              <span>{row.refund_of_id ? "退款" : metrics[row.type]} <MoneyText value={row.amount_cents} /></span>
            </Link>
          ))}
        </details>
      )}
      <p className="mt-2 text-xs text-[var(--muted)]">按发生日统计，退款冲减支出。转账和不计统计的流水已排除。</p>
    </div>
  )
}
