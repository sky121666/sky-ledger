import type { KeyboardEvent, MouseEvent, RefObject } from "react"
import { ArrowBigUp, Check, KeyRound } from "lucide-react"
import { Input } from "@/components/ui"
import { cn } from "@/lib/utils"

export const AUTH_ICON_CLS =
  "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)] transition-colors group-focus-within:text-[var(--ink)]"
export const AUTH_FIELD_BTN_CLS =
  "absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-[var(--muted)] transition-colors outline-none hover:bg-[var(--slot-hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"

export function PasswordStrengthHint({
  capsLock,
  initialized,
  strength,
}: {
  capsLock: boolean
  initialized: boolean
  strength: { level: number; label: string }
}) {
  if (capsLock) {
    return (
      <span role="status" className="inline-flex items-center gap-0.5 rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warn)]">
        <ArrowBigUp aria-hidden size={11} />
        <span>大写锁定</span>
      </span>
    )
  }
  if (initialized) return null
  const toneCls = strength.level === 1 ? "text-[var(--warn)]" : strength.level >= 2 ? "text-[var(--accent-ink)]" : undefined
  return (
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
  )
}

export function ConfirmPasswordField({
  confirmId,
  confirmRef,
  confirmPassword,
  matches,
  showPwd,
  pwdEvents,
  onChange,
}: {
  confirmId: string
  confirmRef: RefObject<HTMLInputElement | null>
  confirmPassword: string
  matches: boolean
  showPwd: boolean
  pwdEvents: {
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
    onKeyUp: (e: KeyboardEvent<HTMLInputElement>) => void
    onClick: (e: MouseEvent<HTMLInputElement>) => void
    onBlur: () => void
  }
  onChange: (value: string) => void
}) {
  return (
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
        <KeyRound aria-hidden size={15} className={AUTH_ICON_CLS} />
        <Input
          ref={confirmRef}
          id={confirmId}
          name="confirm_password"
          type={showPwd ? "text" : "password"}
          autoComplete="new-password"
          className="h-11 rounded-[13px] pl-9 text-[14px]"
          value={confirmPassword}
          {...pwdEvents}
          onChange={(e) => onChange(e.target.value)}
          required
        />
      </div>
    </div>
  )
}
