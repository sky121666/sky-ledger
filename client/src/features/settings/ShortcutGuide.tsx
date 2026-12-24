import { useState } from "react"
import { ChevronDown, Copy } from "lucide-react"
import { Button } from "@/components/ui"
import { copyText, webhookBookId, webhookEndpoint } from "./webhookApi"

export function ShortcutGuide({ token }: { token?: string }) {
  const [open, setOpen] = useState(false)
  const bookId = webhookBookId()
  const fields = [
    ["URL", webhookEndpoint()],
    ["Authorization", `Authorization: Bearer ${token || "<你的Token>"}`],
    ...(bookId ? [["X-Book-ID", `X-Book-ID: ${bookId}`]] : []),
    ["JSON Body", '{"text":"提供的输入"}'],
  ]

  return (
    <div className="mt-4 border-t border-[var(--edge)] pt-3 text-[12.5px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full items-center justify-between gap-2 text-left font-medium text-[var(--ink)]">
        iOS 背面轻点 / 快捷指令 3 步接入指南
        <ChevronDown aria-hidden size={16} strokeWidth={1.75} className={open ? "shrink-0 rotate-180" : "shrink-0"} />
      </button>
      {open && (
        <ol className="mt-2 list-decimal space-y-3 pl-5 leading-relaxed text-[var(--ink-secondary)]">
          <li>在「快捷指令」中新建指令，添加「请求输入」，输入类型选「文本」。</li>
          <li>
            添加「获取 URL 内容」，填入 URL，方法选 POST。将请求头按冒号分成名称和值。
            {!token && "请将 <你的Token> 替换为已保存的 Token。"}
            <div className="my-2 flex flex-wrap gap-2">
              {fields.map(([name, text]) => (
                <Button key={name} type="button" variant="soft" size="sm" onClick={() => void copyText(text, ` ${name}`)}>
                  <Copy aria-hidden size={13} strokeWidth={1.75} />
                  复制 {name}
                </Button>
              ))}
            </div>
            请求体选 JSON，添加文本字段 <code>text</code>，值选择上一步的「提供的输入」变量。
          </li>
          <li>打开 iPhone「设置 → 辅助功能 → 触控 → 轻点背面」，将「轻点两下」绑定到这条快捷指令。此后在任意页面轻点两下背面即可记账。</li>
        </ol>
      )}
    </div>
  )
}
