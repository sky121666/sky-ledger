import { useState, type FormEvent } from "react"
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react"
import { notify, useApiList } from "@/core"
import type { Account, WebhookTokenCreated } from "@/types/api"
import { ShortcutGuide } from "./ShortcutGuide"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, Field, Input, Select, Switch, useConfirm } from "@/components/ui"
import {
  buildCurlSnippet,
  buildShortcutConfig,
  copyText,
  createWebhookToken,
  deleteWebhookToken,
  patchWebhookToken,
  useWebhookTokens,
  webhookBookId,
  webhookEndpoint,
} from "./webhookApi"

export function WebhookTokenCard() {
  const bookId = webhookBookId()
  const tokens = useWebhookTokens()
  const accounts = useApiList<Account>("accounts")
  const confirm = useConfirm()
  const [name, setName] = useState("")
  const [accountId, setAccountId] = useState("0")
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<WebhookTokenCreated | null>(null)

  const accountNameById = new Map(accounts.map((a) => [a.id, a.name]))
  const accountOptions = [
    { value: "0", label: "自动选择首个可用账户" },
    ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
  ]

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!name.trim() || creating) return
    setCreating(true)
    try {
      const res = await createWebhookToken(name, Number(accountId) || 0)
      setCreated(res)
      setName("")
      notify("已生成快捷记账 Token")
    } catch (err) {
      notify(err instanceof Error ? err.message : "生成失败")
    } finally {
      setCreating(false)
    }
  }

  async function handleToggle(id: number, enabled: boolean) {
    try {
      await patchWebhookToken(id, { enabled })
      notify(enabled ? "已启用 Token" : "已停用 Token")
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新失败")
    }
  }

  async function handleDelete(id: number, label: string) {
    const ok = await confirm({
      title: `删除 Token「${label}」？`,
      description: "删除后，使用该 Token 的快捷指令或自动化脚本将立即失效。",
      confirmLabel: "删除",
      destructive: true,
    })
    if (!ok) return
    try {
      await deleteWebhookToken(id)
      if (created?.item.id === id) setCreated(null)
      notify("已删除 Token")
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除失败")
    }
  }

  return (
    <>
      <BentoCard title="创建快捷记账 Token">
        <form className="grid gap-3" onSubmit={(e) => void handleCreate(e)}>
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <Field label="名称">
              <Input
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：iPhone 背面敲击记账"
              />
            </Field>
            <Field label="默认入账账户">
              <Select value={accountId} onValueChange={setAccountId} options={accountOptions} />
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="grid min-w-0 max-w-full gap-1.5 text-[11.5px] text-[var(--muted)]">
              <code className="truncate rounded-lg bg-[var(--slot)] px-2.5 py-1.5">POST {webhookEndpoint()}</code>
              {bookId && (
                <div>
                  当前账本需添加请求头
                  <code className="block select-all break-all text-[var(--ink)]">X-Book-ID: {bookId}</code>
                </div>
              )}
            </div>
            <Button variant="primary" type="submit" loading={creating}>
              <Plus size={14} />
              <span>生成 Token</span>
            </Button>
          </div>
        </form>

        {created && (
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
        )}
        <ShortcutGuide token={created?.token} />
      </BentoCard>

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
                    onCheckedChange={(enabled) => void handleToggle(tok.id, enabled)}
                  />
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label={`删除${tok.name}`}
                    onClick={() => void handleDelete(tok.id, tok.name)}
                  >
                    <Trash2 size={15} />
                  </Button>
                </CleanRow>
              )
            })}
          </div>
        )}
      </BentoCard>
    </>
  )
}
