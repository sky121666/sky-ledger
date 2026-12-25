import { Copy, KeyRound, Trash2 } from "lucide-react"
import type { WebhookToken, WebhookTokenCreated } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, Switch } from "@/components/ui"
import { buildCurlSnippet, buildShortcutConfig, copyText } from "./webhookApi"

export function WebhookCreatedBanner({ created }: { created: WebhookTokenCreated }) {
  return (
    <div className="mt-4 grid gap-2.5 rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/55 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-[var(--ink)]">
          请立即保存明文 Token（仅展示这一次）
        </span>
        <Button size="sm" variant="soft" onClick={() => void copyText(created.token, " Token")}>
          <Copy size={13} />
          <span>复制 Token</span>
        </Button>
      </div>
      <code className="break-all rounded-xl bg-[var(--card)] px-3 py-2 font-mono text-[12px] text-[var(--ink)]">
        {created.token}
      </code>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void copyText(buildShortcutConfig(created.token), " iOS 快捷指令配置")}>
          <Copy size={13} />
          <span>复制 iOS 快捷指令 JSON</span>
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void copyText(buildCurlSnippet(created.token), " cURL 示例")}>
          <Copy size={13} />
          <span>复制 cURL 命令</span>
        </Button>
      </div>
    </div>
  )
}

export function WebhookTokenList({
  tokens,
  accountNameById,
  onToggle,
  onDelete,
}: {
  tokens: WebhookToken[]
  accountNameById: Map<number, string>
  onToggle: (id: number, enabled: boolean) => void
  onDelete: (id: number, label: string) => void
}) {
  return (
    <BentoCard
      title="已创建 Token"
      action={
        <Button size="sm" variant="soft" onClick={() => void copyText(buildCurlSnippet(), " cURL 模板")}>
          <Copy size={13} />
          <span>复制调用模板</span>
        </Button>
      }
    >
      {tokens.length === 0 ? (
        <EmptyState
          kind="first-use"
          size="card"
          title="暂无快捷记账 Token"
          description="生成专属长期 Token，配合 iOS 快捷指令或 Tasker 一键入账"
        />
      ) : (
        <div className="flex flex-col">
          {tokens.map((tok) => {
            const acct = tok.default_account_id ? accountNameById.get(tok.default_account_id) || "已归档账户" : "首个可用账户"
            const last = tok.last_used_at ? `最近 ${tok.last_used_at.slice(0, 16).replace("T", " ")}` : "未使用"
            return (
              <CleanRow
                key={tok.id}
                icon={
                  <span className="grid h-9 w-9 place-items-center rounded-[11px] bg-[var(--slot)] text-[var(--ink-secondary)]">
                    <KeyRound size={16} />
                  </span>
                }
                title={
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate">{tok.name}</span>
                    <Badge tone={tok.enabled ? "accent" : "neutral"}>{tok.enabled ? "启用" : "停用"}</Badge>
                  </span>
                }
                sub={`${tok.token_preview} · ${acct} · 调用 ${tok.use_count} 次 · ${last}`}
              >
                <Switch
                  aria-label={`启用${tok.name}`}
                  checked={tok.enabled}
                  onCheckedChange={(enabled) => onToggle(tok.id, enabled)}
                />
                <Button
                  variant="icon"
                  size="icon-sm"
                  aria-label={`删除${tok.name}`}
                  onClick={() => onDelete(tok.id, tok.name)}
                >
                  <Trash2 size={15} />
                </Button>
              </CleanRow>
            )
          })}
        </div>
      )}
    </BentoCard>
  )
}
