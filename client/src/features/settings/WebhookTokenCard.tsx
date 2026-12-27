import { useState, type FormEvent } from "react"
import { CloudOff, Copy, Plus, Smartphone } from "lucide-react"
import { notify, useApiList } from "@/core"
import type { Account, WebhookTokenCreated } from "@/types/api"
import { ShortcutGuide } from "./ShortcutGuide"
import { BentoCard } from "@/components/bento"
import { Badge, Button, Field, Input, Select, useConfirm } from "@/components/ui"
import {
  copyText,
  createWebhookToken,
  deleteWebhookToken,
  isLocalOnlyWebhookMode,
  LOCAL_QUICK_ADD_URL,
  patchWebhookToken,
  useWebhookTokens,
  webhookBookId,
  webhookEndpoint,
} from "./webhookApi"
import { WebhookCreatedBanner, WebhookTokenList } from "./WebhookTokenList"

function WebhookLocalOnlyCard() {
  return (
    <div className="grid gap-3">
      <BentoCard
        title="本机离线快捷指令"
        action={<Badge tone="accent">立即可用</Badge>}
      >
        <p className="text-[13px] leading-relaxed text-[var(--ink-secondary)]">
          当前为本机离线模式，无需连接服务器即可用 URL Scheme 直接唤起「记一笔」弹窗，配合 iOS 快捷指令或轻点背面使用：
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--slot)] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Smartphone aria-hidden size={15} strokeWidth={1.75} className="shrink-0 text-[var(--accent-ink)]" />
            <code className="truncate font-mono text-[12.5px] text-[var(--ink)]">{LOCAL_QUICK_ADD_URL}</code>
          </div>
          <Button size="sm" variant="primary" onClick={() => void copyText(LOCAL_QUICK_ADD_URL, "本机快捷指令地址")}>
            <Copy size={13} />
            <span>一键复制</span>
          </Button>
        </div>
      </BentoCard>

      <BentoCard
        title="云端自动记账 Webhook"
        action={<Badge tone="neutral">需连接服务器</Badge>}
      >
        <div className="flex items-start gap-2.5 text-[13px] leading-relaxed text-[var(--muted)]">
          <CloudOff aria-hidden size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <p>
            外部 HTTPS Webhook（后台静默入账与截屏 AI 识图）需要先在「设置」中连接自建服务器，连接后再生成外部调用地址与 Token。
          </p>
        </div>
      </BentoCard>
    </div>
  )
}

export function WebhookTokenCard() {
  if (isLocalOnlyWebhookMode()) return <WebhookLocalOnlyCard />
  return <CloudWebhookTokenCard />
}

function CloudWebhookTokenCard() {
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

        {created && <WebhookCreatedBanner created={created} />}
        <ShortcutGuide token={created?.token} />
      </BentoCard>

      <WebhookTokenList
        tokens={tokens}
        accountNameById={accountNameById}
        onToggle={(id, enabled) => void handleToggle(id, enabled)}
        onDelete={(id, label) => void handleDelete(id, label)}
      />
    </>
  )
}
