import { useState } from "react"
import { Button, Field, Input, SegmentedControl, Switch } from "@/components/ui"
import { protocols, type Config, type Credentials, type Destination } from "./api"

const empty = { username: "", secret: "" }

export function RemoteForm({ config, busy, onCancel, onSave }: {
  config: Config
  busy: boolean
  onCancel: () => void
  onSave: (settings: Destination & Credentials) => void
}) {
  const { secure_transport, ...initial } = config
  const [form, setForm] = useState<Destination>(initial)
  const [credentials, setCredentials] = useState<Credentials>(empty)
  const s3 = form.kind === "s3"
  function change(patch: Partial<Destination>) {
    setForm({ ...form, ...patch })
    setCredentials(empty)
  }
  if (!secure_transport) return null
  return (
    <form autoComplete="off" onSubmit={(event) => {
      event.preventDefault()
      if (!busy) onSave({ ...form, ...credentials })
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <SegmentedControl items={protocols} value={form.kind} onChange={(kind) => {
          if (form.kind !== kind) change({ kind, endpoint: "", bucket: "", region: kind === "s3" ? "us-east-1" : "", prefix: "", allow_private_ip: false })
        }} />
        <Field label={s3 ? "S3 服务根地址" : "WebDAV 目录地址"}>
          <Input required type="url" pattern="https://.+" maxLength={2048} value={form.endpoint}
            placeholder={s3 ? "https://s3.example.com" : "https://dav.example.com/ledger/"}
            onChange={(e) => change({ endpoint: e.target.value, allow_private_ip: false })} />
        </Field>
        {s3 && (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Field label="存储桶">
              <Input required value={form.bucket} maxLength={63} onChange={(e) => change({ bucket: e.target.value })} />
            </Field>
            <Field label="区域">
              <Input required value={form.region} maxLength={63} onChange={(e) => change({ region: e.target.value })} />
            </Field>
            <Field label="路径前缀（可选）" className="sm:col-span-2">
              <Input value={form.prefix} maxLength={512} placeholder="backups/ledger" onChange={(e) => change({ prefix: e.target.value })} />
            </Field>
          </div>
        )}
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          {s3 ? "请先建立支持路径式访问的存储桶。" : "请先建立备份目录。"}地址中不要填写凭据或临时签名。
        </p>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">允许访问私网</div>
            <p className="mt-1 text-[13px] text-[var(--muted)]">仅在确认地址属于可信内网存储时开启。</p>
          </div>
          <Switch aria-label="允许访问私网" checked={form.allow_private_ip} onCheckedChange={(allow_private_ip) => change({ allow_private_ip })} />
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label={s3 ? "Access Key ID" : "用户名"}>
            <Input required autoComplete="off" spellCheck={false} type={s3 ? "password" : "text"} value={credentials.username} maxLength={256}
              onChange={(e) => setCredentials({ ...credentials, username: e.target.value })} />
          </Field>
          <Field label={s3 ? "Secret Access Key" : "密码或应用专用密码"}>
            <Input required type="password" autoComplete="new-password" value={credentials.secret} maxLength={2048}
              onChange={(e) => setCredentials({ ...credentials, secret: e.target.value })} />
          </Field>
        </div>
        <p className="text-[13px] text-[var(--muted)]">更改目标或私网授权后，请重新输入凭据。保存后可测试连接。</p>
        <div className="flex flex-wrap justify-end gap-2">
          {config.revision && <Button variant="ghost" onClick={onCancel}>取消</Button>}
          <Button type="submit" variant="primary" loading={busy}>保存连接</Button>
        </div>
      </fieldset>
    </form>
  )
}
