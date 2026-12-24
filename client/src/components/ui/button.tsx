import { Loader2 } from "lucide-react"
import { forwardRef, type ButtonHTMLAttributes } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap font-medium motion-safe:active:translate-y-[0.5px] transition-[transform,translate,scale,background-color,box-shadow,color] duration-150 ease-[var(--ease-out-strong)] outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        primary: "btn-primary-key rounded-xl motion-safe:active:scale-[0.98]",
        secondary: "btn-keycap rounded-xl motion-safe:active:scale-[0.98]",
        soft: "rounded-xl bg-[var(--slot)] text-[var(--ink)] hover:bg-[var(--slot-hover)] motion-safe:active:scale-[0.98]",
        ghost: "rounded-xl text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--ink)] motion-safe:active:scale-[0.98]",
        accent: "rounded-full bg-[var(--accent-soft)] text-[var(--accent-ink)] hover:opacity-90 motion-safe:active:scale-[0.98]",
        danger: "rounded-xl bg-[var(--danger-soft)] text-[var(--danger)] hover:opacity-90 motion-safe:active:scale-[0.98]",
        icon: "rounded-full text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--ink)] motion-safe:active:scale-[0.96]",
      },
      size: {
        sm: "h-8 px-3 text-[12.5px]",
        md: "h-9 px-3.5 text-[13.5px] max-md:h-11 max-md:min-w-[44px]",
        lg: "h-11 px-5 text-[14px]",
        icon: "h-9 w-9 p-0 max-md:h-11 max-md:w-11",
        "icon-sm": "h-7 w-7 p-0 max-md:h-9 max-md:w-9",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  loading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({
  className, variant, size, type = "button", loading = false, disabled, children, ...props
}, ref) => (
  <button
    ref={ref}
    type={type}
    className={cn(buttonVariants({ variant, size }), className)}
    disabled={disabled || loading}
    aria-label={loading && typeof children === "string" ? children : undefined}
    {...props}
    aria-busy={loading || props["aria-busy"]}
  >
    {loading ? (
      <span className="relative inline-grid place-items-center gap-[inherit]">
        <span className="invisible col-start-1 row-start-1 inline-flex items-center gap-[inherit]">{children}</span>
        <Loader2 aria-hidden size={size === "sm" || size === "icon-sm" ? 14 : 16} className="absolute animate-spin" />
      </span>
    ) : children}
  </button>
))
Button.displayName = "Button"
