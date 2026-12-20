import { Button, Field, Input, SegmentedControl, Switch } from "@/components/ui"
import { NotificationAdvancedSection } from "./NotificationAdvancedSection"

const METHOD_ITEMS = { POST: "POST (JSON)", GET: "GET (查询参数)" }

const DEFAULT_TEMPLATE = JSON.stringify(
  {
    source: "sky-ledger",
    event: "{{event}}",
    title: "{{title}}",
    content: "{{content}}",
    timestamp: "{{timestamp}}",
  },
  null,
  2,
)

export function NotificationWebhookFields({
  str,
  cfg,
  hasSecret,
  setField,
  secretPh,
}: {
  str: (k: string) => string
  cfg: Record<string, unknown>
  hasSecret?: boolean
  setField: (k: string, v: unknown) => void
  secretPh: (fallback: string) => string
}) {
  const method = str("method").toUpperCase() === "GET" ? "GET" : "POST"

  return (
    <>
      <SegmentedControl value={method} items={METHOD_ITEMS} onChange={(v) => setField("method", v)} />
      <Field label="目标 Webhook URL">
        <Input
          type="url"
          required={!hasSecret}
          value={str("webhook_url")}
          onChange={(e) => setField("webhook_url", e.target.value)}
          placeholder={secretPh("https://example.com/webhook 或 n8n / Home Assistant 地址")}
        />
      </Field>
      <NotificationAdvancedSection title="请求头、模板与安全" hint="可选">
        <Field label="Bearer Token（可选）">
          <Input
            type="password"
            value={str("bearer_token")}
            onChange={(e) => setField("bearer_token", e.target.value)}
            placeholder={secretPh("自动作为 Authorization: Bearer 请求头发送")}
          />
        </Field>
        <Field label="自定义请求头（可选，每行 Key: Value 或 JSON）">
          <textarea
            rows={2}
            value={str("custom_headers")}
            onChange={(e) => setField("custom_headers", e.target.value)}
            placeholder={"X-Source: sky-ledger"}
            className="w-full rounded-xl border border-[var(--edge-strong)] bg-[var(--slot)] px-3 py-2 font-mono text-[12.5px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
        </Field>
        {method === "POST" && (
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[var(--muted)]">
                Body 模板（可选，支持 {"{{title}} {{content}} {{event}}"}）
              </span>
              <Button variant="soft" size="sm" onClick={() => setField("body_template", DEFAULT_TEMPLATE)}>
                填入默认模板
              </Button>
            </div>
            <textarea
              rows={4}
              value={str("body_template")}
              onChange={(e) => setField("body_template", e.target.value)}
              placeholder="留空发送标准 JSON 载荷"
              className="w-full rounded-xl border border-[var(--edge-strong)] bg-[var(--slot)] px-3 py-2 font-mono text-[12px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}
        <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
          <span>禁止请求局域网 / 本机地址（SSRF 防护）</span>
          <Switch checked={Boolean(cfg.block_private_ip)} onCheckedChange={(v) => setField("block_private_ip", v)} />
        </label>
      </NotificationAdvancedSection>
    </>
  )
}
