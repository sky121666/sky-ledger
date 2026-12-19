import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-10 w-full min-w-0 rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-3 text-[14px] text-[var(--ink)] transition-colors outline-none placeholder:text-[var(--muted)]/80 hover:border-[var(--edge-strong)] focus:border-[var(--accent)] focus:bg-[var(--card)] focus:ring-2 focus:ring-[var(--accent-soft)] disabled:opacity-50 max-md:h-11 max-md:text-[16px]",
      className,
    )}
    {...props}
  />
))
Input.displayName = "Input"

export function Field({
  label,
  error,
  children,
  className,
}: {
  label: string
  error?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cn("grid min-w-0 gap-1.5", className)}>
      <span className="text-[12.5px] font-medium text-[var(--muted)]">{label}</span>
      {children}
      {error && <span className="text-[12px] text-[var(--danger)]">{error}</span>}
    </label>
  )
}
