import { useState } from "react"
import { Button, Field, Input } from "@/components/ui"
import { notify } from "@/core"
import { native } from "@/platform/bridge"
import { getSavedServer, saveServer, submitAuth } from "./api"

export function ConnectionForm() {
  const [url, setUrl] = useState(() => getSavedServer())
  const [error, setError] = useState("")

  if (!native) return null

  return (
    <form
      className="mt-5 grid gap-3 border-t border-[var(--edge)] pt-5"
      onSubmit={(e) => {
        e.preventDefault()
        setError("")
        try {
          saveServer(url)
        } catch (err) {
          setError(err instanceof Error ? err.message : "请输入有效的服务器地址")
        }
      }}
    >
      <Field label="服务器地址" error={error}>
        <Input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://ledger.example.com"
          required
        />
      </Field>
      <Button type="submit" variant="soft" size="lg" className="w-full">
        连接服务器
      </Button>
    </form>
  )
}

export function AuthCardForm({ initialized }: { initialized: boolean }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!initialized && password.length < 6) {
      setError("密码至少 6 位")
      return
    }
    setBusy(true)
    try {
      await submitAuth(initialized, { username: username.trim(), password })
      notify(initialized ? "已登录" : "已创建")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-3.5" onSubmit={handleSubmit}>
      <Field label="用户名">
        <Input
          name="username"
          autoComplete="username"
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
      </Field>
      <Field label="密码" error={error}>
        <Input
          name="password"
          type="password"
          autoComplete={initialized ? "current-password" : "new-password"}
          placeholder={initialized ? "" : "至少 6 位"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </Field>
      <Button type="submit" variant="primary" size="lg" disabled={busy} className="mt-1 w-full">
        {busy ? "处理中…" : initialized ? "登录" : "初始化"}
      </Button>
    </form>
  )
}

export function LockCard({
  onUnlock,
  onFallback,
}: {
  onUnlock: () => Promise<unknown>
  onFallback: () => void
}) {
  return (
    <div className="grid gap-3">
      <Button variant="primary" size="lg" className="w-full" onClick={() => void onUnlock()}>
        生物识别解锁
      </Button>
      <Button variant="soft" size="lg" className="w-full" onClick={onFallback}>
        使用密码登录
      </Button>
    </div>
  )
}

