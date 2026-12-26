import { useState } from "react"
import { ChevronDown, Copy } from "lucide-react"
import { Button, SegmentedControl } from "@/components/ui"
import { copyText, webhookBookId, webhookEndpoint } from "./webhookApi"

type GuideMode = "screenshot" | "text"

export function ShortcutGuide({ token }: { token?: string }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<GuideMode>("screenshot")
  const bookId = webhookBookId()
  const fields = [
    ["URL", webhookEndpoint()],
    ["Authorization", `Authorization: Bearer ${token || "<你的Token>"}`],
    ...(bookId ? [["X-Book-ID", `X-Book-ID: ${bookId}`]] : []),
    ...(mode === "text" ? [["JSON Body", '{"text":"提供的输入"}']] : []),
  ]

  return (
    <div className="mt-4 border-t border-[var(--edge)] pt-3 text-[12.5px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full items-center justify-between gap-2 text-left font-medium text-[var(--ink)]">
        iOS 背面轻点 / 快捷指令 3 步接入指南
        <ChevronDown aria-hidden size={16} strokeWidth={1.75} className={open ? "shrink-0 rotate-180" : "shrink-0"} />
      </button>
      {open && (
        <div className="mt-2.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <SegmentedControl<GuideMode>
              value={mode}
              onChange={setMode}
              items={{ screenshot: "截屏 AI 识图", text: "一句话文字" }}
              className="p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"
            />
          </div>
          {mode === "screenshot" ? (
            <ol className="list-decimal space-y-2.5 pl-5 leading-relaxed text-[var(--ink-secondary)]">
              <li>在「快捷指令」中新建指令，依次添加「<strong>截屏</strong>」→「<strong>转换图像</strong>」（格式选 JPEG，确保小于 4 MB，兼容 iPhone 截图）。</li>
              <li>
                添加「<strong>获取 URL 内容</strong>」，填入 URL，方法选 <code>POST</code>，请求头填入 <code>Authorization</code>{bookId ? " 与 X-Book-ID" : ""}。
                {!token && " 请将 <你的Token> 替换为已保存的 Token。"}
                <div className="my-2 flex flex-wrap gap-2">
                  {fields.map(([name, text]) => (
                    <Button key={name} type="button" variant="soft" size="sm" onClick={() => void copyText(text, ` ${name}`)}>
                      <Copy aria-hidden size={13} strokeWidth={1.75} />
                      复制 {name}
                    </Button>
                  ))}
                </div>
                请求体选「<strong>表单 (Form)</strong>」，添加字段 <code>image</code>，类型选「文件」，值选上一步的「已转换的图像」（也支持 JSON 传 <code>image_base64</code>）。需在「设置 → AI 设置」开启支持视觉的模型。
              </li>
              <li>打开 iPhone「设置 → 辅助功能 → 触控 → 轻点背面」，绑定「轻点两下」到此指令。付款成功页轻点两下背面，自动截屏识图并入账。</li>
            </ol>
          ) : (
            <ol className="list-decimal space-y-2.5 pl-5 leading-relaxed text-[var(--ink-secondary)]">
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
      )}
    </div>
  )
}
