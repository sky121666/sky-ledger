import { useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { run, save } from "@/core"
import type { AuthStatus } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, Field, Input, Switch } from "@/components/ui"
import { Connection, databaseLabel } from "@/features/identity"
import { api, mobile, native, setAuthToken, unlock } from "@/platform/bridge"
import { logout } from "./api"
import { LocalSyncCard } from "./LocalSyncCard"

export function AccountSecurityCard({ section = "all" }: { section?: "all" | "account" | "server" } = {}) {
  const { data: status } = useQuery<AuthStatus>({ queryKey: ["status"], queryFn: () => api("auth/status") as Promise<AuthStatus> })
  const displayName = status?.user?.display_name ?? ""
  const encrypted = status?.encryption_enabled
  const [bio, setBio] = useState(localStorage.bio === "on")
  const [savingPwd, setSavingPwd] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)

  function toggleBio(next: boolean) {
    return run(async () => {
      if (!(await unlock())) throw Error("验证失败")
      localStorage.bio = next ? "on" : "off"
      setBio(next)
    })
  }

  function saveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (savingProfile) return
    const next = String(new FormData(e.currentTarget).get("display_name") ?? "").trim()
    if (!next || next === displayName) return
    setSavingProfile(true)
    void save("auth/profile", { display_name: next }, "PUT").finally(() => setSavingProfile(false))
  }

  function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (savingPwd) return
    setSavingPwd(true)
    const form = e.currentTarget
    const payload = Object.fromEntries(new FormData(form))
    void run(async () => {
      const res = (await api("auth/password", "POST", payload)) as { token?: string }
      if (native && res?.token) setAuthToken(res.token)
      form.reset()
      return "密码已更新"
    }).finally(() => setSavingPwd(false))
  }

  const showAccount = section === "all" || section === "account"

  const profileForm = (
    <form className={section === "all" ? "flex flex-wrap items-end gap-3 border-b border-[var(--edge)] pb-4" : "flex flex-wrap items-end gap-3"} onSubmit={saveProfile}>
      <Field label="显示名称" className="min-w-[180px] flex-1">
        <Input key={displayName} required maxLength={32} name="display_name" defaultValue={displayName} />
      </Field>
      <Button type="submit" size="sm" variant="secondary" loading={savingProfile}>
        保存名称
      </Button>
    </form>
  )

  const envRow = (
    <CleanRow
      title="运行环境与静态加密"
      sub={
        encrypted === true
          ? "AI 与通知通道密钥已使用 AES-256-GCM 加密存储"
          : encrypted === false
            ? "未配置 LEDGER_ENCRYPTION_KEY，密钥在库内以明文保存"
            : "暂时无法确认 AI 与通知通道密钥的加密状态"
      }
    >
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Badge tone="neutral">{databaseLabel(status?.db_driver) ?? "数据库未知"}</Badge>
        {typeof encrypted === "boolean"
          ? <Badge tone={encrypted ? "accent" : "warn"}>{encrypted ? "已加密" : "未加密"}</Badge>
          : <Badge tone="neutral">加密状态未知</Badge>}
      </div>
    </CleanRow>
  )

  return (
    <>
      {section === "all" && (
        <>
          <BentoCard title="个人资料与设备">
            <div className="flex flex-col">
              {profileForm}
              <Connection className="border-b border-[var(--edge)] py-4" />
              {mobile && (
                <CleanRow title="生物识别解锁" sub="冷启动时使用 Face ID 或指纹保护账本">
                  <Switch checked={bio} aria-label="生物识别" onCheckedChange={toggleBio} />
                </CleanRow>
              )}
              {envRow}
            </div>
          </BentoCard>
          <LocalSyncCard />
        </>
      )}

      {section === "account" && <BentoCard title="个人资料">{profileForm}</BentoCard>}

      {section === "server" && (
        <>
          <BentoCard title="服务器与加密状态">
            <div className="flex flex-col">
              <Connection className="border-b border-[var(--edge)] pb-4" />
              {envRow}
            </div>
          </BentoCard>
          <LocalSyncCard />
        </>
      )}

      {showAccount && (
        <BentoCard title="密码与会话">
          <form className="grid gap-3" onSubmit={password}>
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <Field label="当前密码">
                <Input required name="current_password" type="password" autoComplete="current-password" />
              </Field>
              <Field label="新密码">
                <Input required minLength={6} name="new_password" type="password" autoComplete="new-password" placeholder="至少 6 位" />
              </Field>
            </div>
            <div className="flex items-center justify-between pt-2">
              <Button variant="ghost" onClick={logout}>
                退出登录
              </Button>
              <Button variant="primary" type="submit" loading={savingPwd}>
                修改密码
              </Button>
            </div>
          </form>
        </BentoCard>
      )}
    </>
  )
}
