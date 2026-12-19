import { useRef, useState, type FormEvent } from "react"
import { run, save } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Button, Field, Input, Switch, useConfirm } from "@/components/ui"
import { Connection } from "@/features/identity"
import { api, download, mobile, unlock } from "@/platform/bridge"

export function BackupSecurityCard() {
  const picker = useRef<HTMLInputElement>(null)
  const ask = useConfirm()
  const [bio, setBio] = useState(localStorage.bio === "on")
  const [busy, setBusy] = useState(false)
  async function restore(file: File) {
    setBusy(true)
    await run(async () => {
      const data = JSON.parse(await file.text())
      if (data?.format !== "sky-ledger-v2" || data.schema_version !== 1) throw Error("无效的备份格式或版本")
      if (
        !(await ask({
          title: "恢复备份？",
          description: "恢复将原子替换全部账务数据，此操作不可撤销。",
          confirmLabel: "替换并恢复",
          destructive: true,
        }))
      )
        return "已取消"
      await api("backup/restore", "POST", file)
      location.reload()
    })
    setBusy(false)
  }
  function toggle(next: boolean) {
    return run(async () => {
      if (!(await unlock())) throw Error("验证失败")
      localStorage.bio = next ? "on" : "off"
      setBio(next)
    })
  }
  function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    void save("auth/password", Object.fromEntries(new FormData(form)), "POST", () => form.reset())
  }
  return (
    <>
      <BentoCard span={6} title="备份与恢复">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => run(() => download("backup/export", "sky-ledger.json"))}>导出 JSON 备份</Button>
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
          <Button variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>
            从 JSON 恢复
          </Button>
        </div>
      </BentoCard>
      <BentoCard span={6} title="安全与连接">
        <Connection />
        {mobile && (
          <CleanRow title="生物识别">
            <Switch checked={bio} aria-label="生物识别" onCheckedChange={toggle} />
          </CleanRow>
        )}
        <form className="mt-3 grid gap-3" onSubmit={password}>
          <Field label="当前密码">
            <Input required name="current_password" type="password" autoComplete="current-password" />
          </Field>
          <Field label="新密码">
            <Input required minLength={6} name="new_password" type="password" autoComplete="new-password" />
          </Field>
          <Button className="justify-self-end" type="submit">
            修改密码
          </Button>
        </form>
      </BentoCard>
    </>
  )
}
