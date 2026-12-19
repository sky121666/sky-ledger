import type { HTMLAttributes } from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium tabular-nums whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-[var(--slot)] text-[var(--ink-secondary)]",
        accent: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
        warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
        danger: "bg-[var(--danger-soft)] text-[var(--danger)]",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  },
)

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />
}
