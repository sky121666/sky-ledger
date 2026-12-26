import { useEffect, useRef, useState, type ReactNode } from "react"
import { Camera } from "lucide-react"
import { useInRouterContext, useNavigate } from "react-router-dom"
import { QuickInputBar } from "@/components/blocks"
import { Button } from "@/components/ui"
import { WorkspaceTemplatesBar } from "./WorkspaceTemplatesBar"
import { todayISO, useApp } from "@/core"
import { AiQuickAnswerCard, askLedgerQuick, type QuickAskResult, buildIntentUrl, enqueueAiReceipts, parseSmartIntent, predictSmartChips } from "@/features/aiInbox"
import { isBookMember } from "@/platform/bookSession"

export function WorkspaceQuickBar({ embedded = false, footer }: { embedded?: boolean; footer?: ReactNode } = {}) {
  return useInRouterContext()
    ? <RoutedBar embedded={embedded} footer={footer} />
    : <Bar embedded={embedded} footer={footer} navigate={url => { window.location.hash = "#" + url }} />
}

function RoutedBar({ embedded, footer }: { embedded: boolean; footer?: ReactNode }) {
  const navigate = useNavigate()
  return <Bar embedded={embedded} footer={footer} navigate={navigate} />
}

function Bar({ navigate, embedded, footer }: { navigate: (url: string) => void; embedded: boolean; footer?: ReactNode }) {
  const { quick, prefs, user } = useApp()
  const [text, setText] = useState("")
  const picker = useRef<HTMLInputElement>(null)
  const member = isBookMember()
  const aiEnabled = prefs.ai_enabled !== false
  useEffect(() => {
    if (member || !aiEnabled) return
    function paste(event: ClipboardEvent) {
      const clipboard = event.clipboardData
      if (!clipboard || event.defaultPrevented || isBookMember()) return
      if (document.querySelector('[role="dialog"], [data-vaul-drawer][data-state="open"]')) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="textbox"]') &&
        !picker.current?.form?.contains(target)) return
      const images = Array.from(clipboard.files ?? []).filter(file => file.type.startsWith("image/"))
      if (!images.length) {
        for (const item of Array.from(clipboard.items ?? [])) {
          const file = item.type.startsWith("image/") && item.getAsFile()
          if (file) images.push(file)
        }
      }
      if (!images.length) return
      event.preventDefault()
      enqueueAiReceipts(user, images)
    }
    window.addEventListener("paste", paste)
    return () => window.removeEventListener("paste", paste)
  }, [member, aiEnabled, user])
  const parsed = parseSmartIntent(text, todayISO())
  const intent = (member || !aiEnabled) && parsed?.kind === "ask" ? null : parsed
  const serial = useRef(0)
  const [answer, setAnswer] = useState<{
    id: number; question: string; deep: boolean; result?: QuickAskResult; error?: string
  }>()
  async function ask(question: string, deep = false) {
    if (isBookMember()) return
    const request = { id: ++serial.current, question, deep }
    setAnswer(request)
    try {
      const result = await askLedgerQuick(question, deep)
      if (request.id === serial.current) setAnswer({ ...request, result })
    } catch (error) {
      if (request.id === serial.current) setAnswer({ ...request, error: error instanceof Error && error.message || "查账失败" })
    }
  }
  const label = intent?.kind === "lending" ? "建借条" : intent?.kind === "installment" ? "建分期"
    : intent?.kind === "inventory" ? "去入库" : intent?.kind === "ask" ? "查账" : "快速记账"
  return (
    <section
      aria-label="快记操作台"
      className={embedded
        ? "flex w-full min-w-0 flex-col gap-2.5 lg:rounded-[var(--radius-card)] lg:border lg:border-[var(--edge)] lg:bg-[var(--card)] lg:p-4 lg:shadow-[var(--shadow-card)]"
        : "min-w-0"}
    >
      {embedded && (
        <div className="hidden items-center justify-between gap-2 lg:flex">
          <span className="text-xs font-medium text-[var(--ink)]">快记操作台</span>
          <span className="text-[11px] text-[var(--muted)]">
            {!member && aiEnabled ? "自然语言 · 查账 · 贴图" : "自然语言记账"}
          </span>
        </div>
      )}
      <QuickInputBar
        className={embedded ? "mb-0" : "mb-3"}
        ariaLabel="快速记账输入"
        placeholder="午餐 38"
        submitLabel={label}
        value={text}
        onChange={setText}
        predictions={predictSmartChips(intent, prefs.hide_amounts)}
        onSubmit={trimmed => {
          const url = intent && buildIntentUrl(intent)
          if (intent?.kind === "ask" && !isBookMember() && aiEnabled) void ask(intent.question)
          else if (url) navigate(url)
          else quick(trimmed)
          setText("")
        }}
        trailing={!member && aiEnabled && <>
          <input ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
            onChange={event => {
              const files = event.target.files
              if (files?.length) void enqueueAiReceipts(user, files)
              event.target.value = ""
            }} />
          <Button type="button" variant="ghost" size="icon-sm" aria-label="批量小票后台识图"
            className="size-9 rounded-[var(--radius-chip)] text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--ink)] max-md:size-9"
            title="拍小票 / 多图后台识图" onClick={() => picker.current?.click()}>
            <Camera size={17} strokeWidth={1.75} />
          </Button>
        </>}
      />
      <WorkspaceTemplatesBar embedded={embedded} />
      {!member && aiEnabled && answer && (
        <AiQuickAnswerCard key={answer.id} question={answer.question} result={answer.result} error={answer.error}
          onRetry={() => void ask(answer.question, answer.deep)} onDeep={() => void ask(answer.question, true)}
          onClose={() => { serial.current++; setAnswer(undefined) }} />
      )}
      {footer}
    </section>
  )
}
