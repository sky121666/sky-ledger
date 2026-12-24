import { useRef, useState } from "react"
import { Camera } from "lucide-react"
import { useInRouterContext, useNavigate } from "react-router-dom"
import { QuickInputBar } from "@/components/blocks"
import { Button } from "@/components/ui"
import { todayISO, useApp } from "@/core"
import { buildIntentUrl, enqueueAiReceipts, parseSmartIntent, predictSmartChips } from "@/features/aiInbox"
import { isBookMember } from "@/platform/bookSession"

export function WorkspaceQuickBar() {
  return useInRouterContext() ? <RoutedBar /> : <Bar navigate={url => { window.location.hash = "#" + url }} />
}

function RoutedBar() {
  const navigate = useNavigate()
  return <Bar navigate={navigate} />
}

function Bar({ navigate }: { navigate: (url: string) => void }) {
  const { quick, prefs, user } = useApp()
  const [text, setText] = useState("")
  const picker = useRef<HTMLInputElement>(null)
  const intent = parseSmartIntent(text, todayISO())
  const label = intent?.kind === "lending" ? "建借条" : intent?.kind === "installment" ? "建分期"
    : intent?.kind === "inventory" ? "去入库" : "快速记账"
  return (
    <QuickInputBar
      className="mb-3"
      ariaLabel="快速记账输入"
      placeholder="如「午餐 38」，回车记账"
      submitLabel={label}
      value={text}
      onChange={setText}
      predictions={predictSmartChips(intent, prefs.hide_amounts)}
      onSubmit={trimmed => {
        const url = intent && buildIntentUrl(intent)
        if (url) navigate(url)
        else quick(trimmed)
        setText("")
      }}
      trailing={!isBookMember() && <>
        <input ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
          onChange={event => {
            const files = event.target.files
            if (files?.length) void enqueueAiReceipts(user, files)
            event.target.value = ""
          }} />
        <Button type="button" variant="ghost" size="icon-sm" aria-label="批量小票后台识图"
          className="size-9 rounded-[8px] text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--ink)] max-md:size-9"
          title="拍小票 / 多图后台识图" onClick={() => picker.current?.click()}>
          <Camera size={17} strokeWidth={1.75} />
        </Button>
      </>}
    />
  )
}
