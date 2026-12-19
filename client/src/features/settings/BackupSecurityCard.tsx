import { useRef, useState, type FormEvent } from "react"
import { run, save } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Button, Field, Input, Switch, useConfirm } from "@/components/ui"
import { Connection } from "@/features/identity"
import { api, download, mobile, unlock } from "@/platform/bridge"
import { logout } from "./api"

export function BackupSecurityCard() {
  const picker = useRef<HTMLInputElement>(null)
  const ask = useConfirm()
  const [bio, setBio] = useState(localStorage.bio === "on")
  const [busy, setBusy] = useState<"export" | "restore" | "demo" | "reset">()
  const [saving, setSaving] = useState(false)

  function exportBackup() {
    setBusy("export")
    void run(() => download("backup/export", "sky-ledger.json")).finally(() => setBusy(undefined))
  }

  async function restore(file: File) {
    setBusy("restore")
    await run(async () => {
      const data = JSON.parse(await file.text())
      if (data?.format !== "sky-ledger-v2" || data.schema_version !== 1) throw Error("无效的备份格式或版本")
      const ok = await ask({
        title: "恢复备份？",
        description: "将原子替换全部账务数据，此操作不可撤销。",
        confirmLabel: "替换并恢复",
        destructive: true,
      })
      if (!ok) return "已取消"
      await api("backup/restore", "POST", file)
      location.reload()
    })
    setBusy(undefined)
  }

  async function fillDemo() {
    const ok = await ask({
      title: "填充 1 年演示数据？",
      description: "将重置当前账务表并生成过去 12 个月的演示流水、预算、分期与药箱。",
      confirmLabel: "立即填充",
    })
    if (!ok) return
    setBusy("demo")
    await run(async () => {
      const res = await api("backup/seed-demo", "POST", {})
      return `已生成 ${res.months} 个月 · ${res.transactions} 笔演示交易`
    })
    setBusy(undefined)
  }

  async function resetLedger() {
    const ok = await ask({
      title: "清空账务数据？",
      description: "仅保留账号、外观偏好、AI 服务商与默认分类。",
      confirmLabel: "确认清空",
      destructive: true,
    })
    if (!ok) return
    setBusy("reset")
    await run(() => api("backup/clear-data", "POST", {}))
    setBusy(undefined)
  }

  function toggleBio(next: boolean) {
    return run(async () => {
      if (!(await unlock())) throw Error("验证失败")
      localStorage.bio = next ? "on" : "off"
      setBio(next)
    })
  }

  function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    const form = e.currentTarget
    void save("auth/password", Object.fromEntries(new FormData(form)), "POST", () => form.reset())
      .finally(() => setSaving(false))
  }

  return (
    <>
      <BentoCard span={6} title="数据与演示">
        <div className="flex flex-col">
          <CleanRow title="全量备份" sub="导出或恢复 JSON 全量备份">
            <Button size="sm" loading={busy === "export"} disabled={!!busy} onClick={exportBackup}>
              导出
            </Button>
            <input
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label="选择备份"
              ref={picker}
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ""
                if (file) void restore(file)
              }}
            />
            <Button size="sm" variant="soft" loading={busy === "restore"} disabled={!!busy} onClick={() => picker.current?.click()}>
              恢复
            </Button>
          </CleanRow>
          <CleanRow title="演示数据" sub="生成近 12 个月完整示例账务">
            <Button size="sm" variant="primary" loading={busy === "demo"} disabled={!!busy} onClick={() => void fillDemo()}>
              填充 1 年数据
            </Button>
          </CleanRow>
          <CleanRow title="重置账本" sub="清空流水与预算，保留账号与分类">
            <Button size="sm" variant="danger" loading={busy === "reset"} disabled={!!busy} onClick={() => void resetLedger()}>
              清空账务
            </Button>
          </CleanRow>
        </div>
      </BentoCard>
      <BentoCard span={6} title="账号与安全">
        <Connection />
        {mobile && (
          <CleanRow title="生物识别">
            <Switch checked={bio} aria-label="生物识别" onCheckedChange={toggleBio} />
          </CleanRow>
        )}
        <form className="grid gap-3 pt-1" onSubmit={password}>
          <Field label="当前密码">
            <Input required name="current_password" type="password" autoComplete="current-password" />
          </Field>
          <Field label="新密码">
            <Input required minLength={6} name="new_password" type="password" autoComplete="new-password" placeholder="至少 6 位" />
          </Field>
          <div className="flex items-center justify-between pt-2">
            <Button variant="ghost" onClick={logout}>
              退出登录
            </Button>
            <Button variant="primary" type="submit" loading={saving}>
              修改密码
            </Button>
          </div>
        </form>
      </BentoCard>
    </>
  )
}
