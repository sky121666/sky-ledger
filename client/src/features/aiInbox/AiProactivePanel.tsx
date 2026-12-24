import { X } from "lucide-react"
import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui"
import { useApp } from "@/core"
import type { useProactiveDigest } from "./proactiveDigest"

interface Props {
  digest: ReturnType<typeof useProactiveDigest>
  month: string
}

export function AiProactivePanel({ digest, month }: Props) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <section aria-label="AI 整理建议" className="min-w-0 text-[13px]">
      {digest.items.map(item => (
        <div key={item.key} className="flex items-center gap-1 border-t border-[var(--edge)] py-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 font-medium">
              {item.title}
              {item.amountCents !== undefined && <MoneyText value={item.amountCents} />}
            </div>
            <div className="truncate text-xs text-[var(--muted)]">
              {hidden ? `${month} · 摘要已隐藏` : item.sub}
            </div>
          </div>
          {"href" in item ? (
            <Link className={cn(buttonVariants({ variant: "soft", size: "sm" }), "no-underline")} to={item.href}>{item.actionLabel}</Link>
          ) : (
            <Button size="sm" variant="soft" disabled={!!digest.busyKey} onClick={() => void digest.runAction(item)}>
              {digest.busyKey === item.key ? "处理中…" : item.actionLabel}
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" aria-label="忽略此条建议" disabled={digest.busyKey === item.key}
            onClick={() => digest.dismiss(item.key)}>
            <X size={15} strokeWidth={1.75} />
          </Button>
        </div>
      ))}
    </section>
  )
}
