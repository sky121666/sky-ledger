import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react"
import { ArrowBigUp, ArrowRight, Check, CircleAlert, Eye, EyeOff, KeyRound, User, X } from "lucide-react"
import { Button, Input } from "@/components/ui"
import { cn } from "@/lib/utils"
import { getPasswordStrength, readLastUsername, submitAuth, writeLastUsername } from "./api"

const ICON_CLS =
  "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)] transition-colors group-focus-within:text-[var(--ink)]"
const FIELD_BTN_CLS =
  "absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-[var(--muted)] transition-colors outline-none hover:bg-[var(--slot-hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"

export function AuthCardForm({ initialized }: { initialized: boolean }) {
  const usernameId = useId()
  const passwordId = useId()
  const confirmId = useId()
  const userRef = useRef<HTMLInputElement>(null)
  const pwdRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const [initialUser] = useState(() => (initialized ? readLastUsername() : ""))
  const [username, setUsername] = useState(initialUser)
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPwd, setShowPwd] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [error, setError] = useState("")

  const [allowAutoFocus] = useState(
    () => !(typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px), (pointer: coarse)").matches),
  )
  const focusPwdFirst = initialized && Boolean(initialUser)
  const strength = getPasswordStrength(password)
  const matches = confirmPassword.length > 0 && password === confirmPassword
  const submitLabel = unlocked
    ? (initialized ? "已解锁" : "已创建")
    : (initialized ? "登录" : "创建账本")
  const toneCls = strength.level === 1 ? "text-[var(--warn)]" : strength.level >= 2 ? "text-[var(--accent-ink)]" : undefined

  const clearError = () => {
    if (error) setError("")
  }
  const syncCaps = (e: KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") setCapsLock(e.getModifierState("CapsLock"))
  }
  const fail = (message: string, target?: HTMLInputElement | null) => {
    setError(message)
    if (shaking) {
      setShaking(false)
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setShaking(true))
      else setShaking(true)
    } else setShaking(true)
    target?.focus()
    target?.select?.()
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy || unlocked) return
    setError("")
    const trimmedUser = username.trim()
    if (!trimmedUser) return fail("请输入用户名", userRef.current)
    if (!initialized && password.length < 6) return fail("密码至少 6 位", pwdRef.current)
    if (!initialized && password !== confirmPassword) return fail("两次输入的密码不一致", confirmRef.current)
    setBusy(true)
    try {
      await submitAuth(initialized, { username: trimmedUser, password }, () => setUnlocked(true))
    } catch (err) {
      setUnlocked(false)
      fail(err instanceof Error ? err.message : String(err), pwdRef.current)
    } finally {
      setBusy(false)
    }
  }

  const pwdEvents = { onKeyDown: syncCaps, onKeyUp: syncCaps, onClick: syncCaps, onBlur: () => setCapsLock(false) }

  return (
    <form className={cn("grid gap-3.5", shaking && "auth-shake")} onAnimationEnd={() => setShaking(false)} onSubmit={handleSubmit}>
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={usernameId} className="text-[12.5px] font-medium text-[var(--muted)]">用户名</label>
        <div className="group relative">
          <User aria-hidden size={15} className={ICON_CLS} />
          <Input
            ref={userRef}
            id={usernameId}
            name="username"
            autoComplete="username"
            autoFocus={allowAutoFocus && !focusPwdFirst}
            className={cn("h-11 rounded-[13px] pl-9 text-[14px]", username.length > 0 && "pr-10")}
            value={username}
            onChange={(e) => { setUsername(e.target.value); clearError() }}
            required
          />
          {username.length > 0 && !busy && !unlocked && (
            <button
              type="button"
              aria-label="清空用户名"
              className={FIELD_BTN_CLS}
              onClick={() => { setUsername(""); writeLastUsername(""); clearError(); userRef.current?.focus() }}
            >
              <X aria-hidden size={13.5} />
            </button>
          )}
        </div>
      </div>

      <div className="grid min-w-0 gap-1.5">
        <div className="flex min-h-[18px] items-center justify-between gap-2">
          <label htmlFor={passwordId} className="text-[12.5px] font-medium text-[var(--muted)]">密码</label>
          {capsLock ? (
            <span role="status" className="inline-flex items-center gap-0.5 rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warn)]">
              <ArrowBigUp aria-hidden size={11} />
              <span>大写锁定</span>
            </span>
          ) : !initialized ? (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--muted)]">
              <span aria-hidden="true" className="inline-flex items-center gap-1">
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={cn(
                      "h-1.5 w-3.5 rounded-full transition-colors duration-200",
                      strength.level >= step ? (strength.level === 1 ? "bg-[var(--warn)]" : "bg-[var(--accent)]") : "bg-[var(--edge-strong)]",
                    )}
                  />
                ))}
              </span>
              <span className={toneCls}>{strength.label}</span>
            </span>
          ) : null}
        </div>
        <div className="group relative">
          <KeyRound aria-hidden size={15} className={ICON_CLS} />
          <Input
            ref={pwdRef}
            id={passwordId}
            name="password"
            type={showPwd ? "text" : "password"}
            autoComplete={initialized ? "current-password" : "new-password"}
            autoFocus={allowAutoFocus && focusPwdFirst}
            className="h-11 rounded-[13px] pl-9 pr-10 text-[14px]"
            value={password}
            {...pwdEvents}
            onChange={(e) => { setPassword(e.target.value); clearError() }}
            required
          />
          <button type="button" aria-label={showPwd ? "隐藏密码" : "显示密码"} className={FIELD_BTN_CLS} onClick={() => setShowPwd((v) => !v)}>
            {showPwd ? <EyeOff aria-hidden size={15} /> : <Eye aria-hidden size={15} />}
          </button>
        </div>
      </div>

      {!initialized && (
        <div className="grid min-w-0 gap-1.5">
          <div className="flex min-h-[18px] items-center justify-between gap-2">
            <label htmlFor={confirmId} className="text-[12.5px] font-medium text-[var(--muted)]">确认密码</label>
            {confirmPassword.length > 0 && (
              <span className={cn("inline-flex items-center gap-0.5 text-[11.5px] font-medium", matches ? "text-[var(--accent-ink)]" : "text-[var(--warn)]")}>
                {matches && <Check aria-hidden size={12} />}
                <span>{matches ? "密码一致" : "尚未一致"}</span>
              </span>
            )}
          </div>
          <div className="group relative">
            <KeyRound aria-hidden size={15} className={ICON_CLS} />
            <Input
              ref={confirmRef}
              id={confirmId}
              name="confirm_password"
              type={showPwd ? "text" : "password"}
              autoComplete="new-password"
              className="h-11 rounded-[13px] pl-9 text-[14px]"
              value={confirmPassword}
              {...pwdEvents}
              onChange={(e) => { setConfirmPassword(e.target.value); clearError() }}
              required
            />
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="bento-card-anim flex items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
          <CircleAlert aria-hidden size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Button type="submit" variant="ghost" size="lg" loading={busy} aria-label={submitLabel} className="btn-auth-primary mt-2 h-11 w-full rounded-[13px] text-[14px] font-semibold">
        {unlocked ? (
          <><Check aria-hidden size={16} className="check-pop" /><span>{submitLabel}</span></>
        ) : (
          <><span>{submitLabel}</span><ArrowRight aria-hidden size={15} /><kbd aria-hidden className="ml-0.5 hidden h-[17px] min-w-[17px] place-items-center rounded-[5px] border border-current/25 px-1 text-[10px] leading-none opacity-65 lg:inline-grid">↵</kbd></>
        )}
      </Button>
    </form>
  )
}
