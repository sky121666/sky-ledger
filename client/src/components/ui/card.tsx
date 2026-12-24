import type { HTMLAttributes } from "react"
import { cn } from "@/lib/utils"

export function Card({ className, animate = true, ...props }: HTMLAttributes<HTMLDivElement> & { animate?: boolean }) {
  return (
    <section
      data-slot="card"
      className={cn(
        animate && "bento-card-anim",
        "flex min-w-0 flex-col rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-5 shadow-[var(--shadow-card)] max-md:p-4",
        className,
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-4 flex items-center justify-between gap-2", className)} {...props} />
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("m-0 text-[14px] font-semibold tracking-[-0.01em] text-[var(--ink-secondary)]", className)} {...props} />
}
