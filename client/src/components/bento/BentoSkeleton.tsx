import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui"

export function BentoGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("bento-grid mt-4 grid grid-cols-12 gap-4 max-md:gap-3", className)}>
      {children}
    </div>
  )
}

export function BentoSkeleton({ compact = false }: { compact?: boolean }) {
  const narrow = "col-span-5 max-md:col-span-12"
  const wide = "col-span-7 max-md:col-span-12"
  return (
    <BentoGrid>
      {compact ? <>
        <Skeleton className="col-span-12 h-[250px]" />
        <Skeleton className="col-span-12 h-[210px]" />
      </> : <>
        {/* Budget / five recent transactions */}
        <Skeleton className={cn(narrow, "h-[390px] max-md:h-[232px]")} />
        <Skeleton className={cn(wide, "h-[390px] max-md:h-[382px]")} />
        {/* Five categories / seven-day flow */}
        <Skeleton className={cn(narrow, "h-[344px] max-md:h-[340px]")} />
        <Skeleton className={cn(wide, "h-[344px] max-md:h-[276px]")} />
        <Skeleton className={cn(narrow, "h-[240px]")} />
        <Skeleton className={cn(wide, "h-[240px]")} />
      </>}
    </BentoGrid>
  )
}
