import type { NotificationChannelType } from "@/types/api"
import { Button, Field, Input, SegmentedControl, Switch } from "@/components/ui"
import { BRIDGE_ITEMS, SMTP_PRESETS } from "./notificationConfig"
import { NotificationAdvancedSection } from "./NotificationAdvancedSection"

const WECOM_MODES = { webhook: "群机器人", app: "自建应用" }
const WECHAT_MODES = { official: "官方服务号/测试号", bridge: "订阅号推送桥接" }
const BARK_LEVELS = { active: "默认", timeSensitive: "时效性", passive: "静默" }

export function NotificationChannelFields({
  type,
  cfg,
  str,
  hasSecret,
  setField,
  setCfg,
  secretPh,
}: {
  type: NotificationChannelType
  cfg: Record<string, unknown>
  str: (k: string) => string
  hasSecret?: boolean
  setField: (k: string, v: unknown) => void
  setCfg: (fn: (prev: Record<string, unknown>) => Record<string, unknown>) => void
  secretPh: (fallback: string) => string
}) {
  const wecomMode = str("mode") === "app" ? "app" : "webhook"
  const mpMode = str("mode") === "bridge" ? "bridge" : "official"
  const bridge = str("bridge_provider") || "pushplus"
  const barkLevel = str("level") || "active"

  if (type === "wecom") {
    return (
      <>
        <SegmentedControl value={wecomMode} items={WECOM_MODES} onChange={(v) => setField("mode", v)} />
        {wecomMode === "webhook" ? (
          <>
            <Field label="Webhook 地址">
              <Input
                type="url"
                required={!hasSecret}
                value={str("webhook_url")}
                onChange={(e) => setField("webhook_url", e.target.value)}
                placeholder={secretPh("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...")}
              />
            </Field>
            <NotificationAdvancedSection title="群机器人选项" hint="可选">
              <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
                <span>发送时 @所有人</span>
                <Switch checked={Boolean(cfg.mention_all)} onCheckedChange={(v) => setField("mention_all", v)} />
              </label>
            </NotificationAdvancedSection>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <Field label="企业 CorpID"><Input required value={str("corp_id")} onChange={(e) => setField("corp_id", e.target.value)} /></Field>
            <Field label="应用 AgentID"><Input required value={str("agent_id")} onChange={(e) => setField("agent_id", e.target.value)} /></Field>
            <Field label="应用 Secret"><Input type="password" required={!hasSecret} value={str("corp_secret")} onChange={(e) => setField("corp_secret", e.target.value)} placeholder={secretPh("必填")} /></Field>
            <Field label="接收成员"><Input value={str("to_user")} onChange={(e) => setField("to_user", e.target.value)} placeholder="@all" /></Field>
          </div>
        )}
      </>
    )
  }

  if (type === "dingtalk") {
    return (
      <>
        <Field label="Webhook 地址">
          <Input type="url" required={!hasSecret} value={str("webhook_url")} onChange={(e) => setField("webhook_url", e.target.value)} placeholder={secretPh("https://oapi.dingtalk.com/robot/send?access_token=...")} />
        </Field>
        <NotificationAdvancedSection title="安全设置" hint="可选">
          <Field label="加签密钥（可选）">
            <Input type="password" value={str("secret")} onChange={(e) => setField("secret", e.target.value)} placeholder={secretPh("SEC...")} />
          </Field>
        </NotificationAdvancedSection>
      </>
    )
  }

  if (type === "feishu") {
    return (
      <>
        <Field label="飞书机器人 Webhook 地址">
          <Input type="url" required={!hasSecret} value={str("webhook_url")} onChange={(e) => setField("webhook_url", e.target.value)} placeholder={secretPh("https://open.feishu.cn/open-apis/bot/v2/hook/...")} />
        </Field>
        <NotificationAdvancedSection title="安全设置" hint="可选">
          <Field label="签名校验密钥（可选）">
            <Input type="password" value={str("secret")} onChange={(e) => setField("secret", e.target.value)} placeholder={secretPh("开启签名校验后填写")} />
          </Field>
        </NotificationAdvancedSection>
      </>
    )
  }

  if (type === "telegram") {
    return (
      <>
        <Field label="Bot Token">
          <Input type="password" required={!hasSecret} value={str("bot_token")} onChange={(e) => setField("bot_token", e.target.value)} placeholder={secretPh("123456:ABC-DEF...")} />
        </Field>
        <Field label="Chat ID">
          <Input required value={str("chat_id")} onChange={(e) => setField("chat_id", e.target.value)} placeholder="数字 ID 或 @channel" />
        </Field>
        <NotificationAdvancedSection title="网络代理" hint="可选">
          <Field label="自定义 API 反代地址（可选）">
            <Input type="url" value={str("api_base")} onChange={(e) => setField("api_base", e.target.value)} placeholder="https://api.telegram.org" />
          </Field>
        </NotificationAdvancedSection>
      </>
    )
  }

  if (type === "bark") {
    return (
      <>
        <Field label="Device Key 或完整推送 URL">
          <Input type="password" required={!hasSecret} value={str("device_key")} onChange={(e) => setField("device_key", e.target.value)} placeholder={secretPh("填入 Bark App 首页复制的 Key")} />
        </Field>
        <NotificationAdvancedSection title="Bark 选项" hint="可选">
          <Field label="Bark 服务地址">
            <Input type="url" value={str("server_url")} onChange={(e) => setField("server_url", e.target.value)} placeholder="https://api.day.app（可填自建地址）" />
          </Field>
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <Field label="通知分组（可选）"><Input value={str("group")} onChange={(e) => setField("group", e.target.value)} placeholder="sky账本" /></Field>
            <Field label="提示音（可选）"><Input value={str("sound")} onChange={(e) => setField("sound", e.target.value)} placeholder="minuet / bell" /></Field>
          </div>
          <Field label="提醒级别">
            <SegmentedControl value={barkLevel} items={BARK_LEVELS} onChange={(v) => setField("level", v)} />
          </Field>
        </NotificationAdvancedSection>
      </>
    )
  }

  if (type === "email") {
    return (
      <>
        <div className="flex flex-wrap gap-1.5">
          {SMTP_PRESETS.map((p) => (
            <Button key={p.label} variant="soft" size="sm" onClick={() => setCfg((prev) => ({ ...prev, smtp_host: p.host, smtp_port: p.port, use_tls: p.use_tls }))}>
              {p.label}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-1">
          <Field label="SMTP 主机" className="col-span-2 max-sm:col-span-1"><Input required value={str("smtp_host")} onChange={(e) => setField("smtp_host", e.target.value)} placeholder="smtp.qq.com" /></Field>
          <Field label="端口"><Input type="number" required value={str("smtp_port")} onChange={(e) => setField("smtp_port", Number(e.target.value))} placeholder="465" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
          <Field label="发件账号"><Input required value={str("username")} onChange={(e) => setField("username", e.target.value)} placeholder="you@qq.com" /></Field>
          <Field label="授权码 / 密码"><Input type="password" required={!hasSecret} value={str("password")} onChange={(e) => setField("password", e.target.value)} placeholder={secretPh("SMTP 授权码")} /></Field>
          <Field label="收件邮箱" className="col-span-2 max-sm:col-span-1"><Input required value={str("to_addrs")} onChange={(e) => setField("to_addrs", e.target.value)} placeholder="多个邮箱用逗号分隔" /></Field>
        </div>
        <NotificationAdvancedSection title="传输安全" hint="可选">
          <label className="flex h-10 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 px-3 text-[13px] font-medium text-[var(--ink)]">
            <span>使用 SSL/TLS 直连（465 端口开启）</span>
            <Switch checked={Boolean(cfg.use_tls)} onCheckedChange={(v) => setField("use_tls", v)} />
          </label>
        </NotificationAdvancedSection>
      </>
    )
  }

  return (
    <>
      <SegmentedControl value={mpMode} items={WECHAT_MODES} onChange={(v) => setField("mode", v)} />
      {mpMode === "official" ? (
        <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
          <Field label="AppID"><Input required value={str("app_id")} onChange={(e) => setField("app_id", e.target.value)} /></Field>
          <Field label="AppSecret"><Input type="password" required={!hasSecret} value={str("app_secret")} onChange={(e) => setField("app_secret", e.target.value)} placeholder={secretPh("必填")} /></Field>
          <Field label="模板 ID"><Input required value={str("template_id")} onChange={(e) => setField("template_id", e.target.value)} /></Field>
          <Field label="接收者 OpenID"><Input required value={str("open_id")} onChange={(e) => setField("open_id", e.target.value)} /></Field>
          <div className="col-span-2 max-sm:col-span-1">
            <NotificationAdvancedSection title="消息跳转" hint="可选">
              <Field label="点击跳转链接（可选)"><Input type="url" value={str("jump_url")} onChange={(e) => setField("jump_url", e.target.value)} placeholder="https://..." /></Field>
            </NotificationAdvancedSection>
          </div>
        </div>
      ) : (
        <>
          <SegmentedControl value={bridge} items={BRIDGE_ITEMS} onChange={(v) => setField("bridge_provider", v)} />
          <Field label="推送 Token / SendKey">
            <Input type="password" required={!hasSecret} value={str("push_token")} onChange={(e) => setField("push_token", e.target.value)} placeholder={secretPh("填写平台 Token")} />
          </Field>
          {bridge === "wxpusher" && (
            <NotificationAdvancedSection title="接收者设置" hint="可选">
              <Field label="WxPusher UID">
                <Input required value={str("uid")} onChange={(e) => setField("uid", e.target.value)} placeholder="UID_xxx，多个用逗号分隔" />
              </Field>
            </NotificationAdvancedSection>
          )}
        </>
      )}
    </>
  )
}
