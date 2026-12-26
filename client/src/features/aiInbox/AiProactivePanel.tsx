import { ArrowUpRight, X } from "lucide-react"
import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui"
import { notify, useApp } from "@/core"
import type { useProactiveDigest } from "./proactiveDigest"

interface Props {
  digest: ReturnType<typeof useProactiveDigest>
  month: string
  onNavigate?: () => void
}

export function AiProactivePanel({ digest, month, onNavigate }: Props) {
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
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="sm"
                variant="soft"
                onClick={() => {
                  digest.dismiss(item.key)
                  notify("已确认核对")
                }}
              >
                已核对
              </Button>
              <Link
                className={cn(
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "gap-0.5 px-2 text-xs text-[var(--muted)] no-underline hover:text-[var(--ink)]",
                )}
                to={item.href}
                onClick={onNavigate}
              >
                查看
                <ArrowUpRight size={13} strokeWidth={1.75} aria-hidden />
              </Link>
            </div>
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
