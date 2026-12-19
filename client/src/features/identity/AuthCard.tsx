import { useId, useState, type FormEvent } from "react"
import { ArrowRight, CircleAlert, Eye, EyeOff, KeyRound, User } from "lucide-react"
import { Button, Input } from "@/components/ui"
import { submitAuth } from "./api"

const ICON_CLS =
  "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)] transition-colors group-focus-within:text-[var(--ink)]"

export function AuthCardForm({ initialized }: { initialized: boolean }) {
  const usernameId = useId()
  const passwordId = useId()
  const confirmId = useId()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPwd, setShowPwd] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const clearError = () => {
    if (error) setError("")
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    setError("")
    const trimmedUser = username.trim()
    if (!trimmedUser) {
      setError("请输入用户名")
      return
    }
    if (!initialized && password.length < 6) {
      setError("密码至少 6 位")
      return
    }
    if (!initialized && password !== confirmPassword) {
      setError("两次输入的密码不一致")
      return
    }
    setBusy(true)
    try {
      await submitAuth(initialized, { username: trimmedUser, password })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-3.5" onSubmit={handleSubmit}>
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={usernameId} className="text-[12.5px] font-medium text-[var(--muted)]">
          用户名
        </label>
        <div className="group relative">
          <User aria-hidden size={15} className={ICON_CLS} />
          <Input
            id={usernameId}
            name="username"
            autoComplete="username"
            autoFocus
            className="h-11 pl-9 text-[14px]"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value)
              clearError()
            }}
            required
          />
        </div>
      </div>

      <div className="grid min-w-0 gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={passwordId} className="text-[12.5px] font-medium text-[var(--muted)]">
            密码
          </label>
          {!initialized && (
            <span className="text-[11.5px] text-[var(--muted)]/80">至少 6 位</span>
          )}
        </div>
        <div className="group relative">
          <KeyRound aria-hidden size={15} className={ICON_CLS} />
          <Input
            id={passwordId}
            name="password"
            type={showPwd ? "text" : "password"}
            autoComplete={initialized ? "current-password" : "new-password"}
            className="h-11 pl-9 pr-10 text-[14px]"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              clearError()
            }}
            required
          />
          <button
            type="button"
            aria-label={showPwd ? "隐藏密码" : "显示密码"}
            onClick={() => setShowPwd((v) => !v)}
            className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-[var(--muted)] transition-colors outline-none hover:bg-[var(--slot-hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {showPwd ? <EyeOff aria-hidden size={15} /> : <Eye aria-hidden size={15} />}
          </button>
        </div>
      </div>

      {!initialized && (
        <div className="grid min-w-0 gap-1.5">
          <label htmlFor={confirmId} className="text-[12.5px] font-medium text-[var(--muted)]">
            确认密码
          </label>
          <div className="group relative">
            <KeyRound aria-hidden size={15} className={ICON_CLS} />
            <Input
              id={confirmId}
              name="confirm_password"
              type={showPwd ? "text" : "password"}
              autoComplete="new-password"
              className="h-11 pl-9 text-[14px]"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                clearError()
              }}
              required
            />
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]"
        >
          <CircleAlert aria-hidden size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={busy}
        className="mt-1.5 w-full"
      >
        <span>{initialized ? "登录" : "创建账本"}</span>
        <ArrowRight aria-hidden size={15} />
      </Button>
    </form>
  )
}
