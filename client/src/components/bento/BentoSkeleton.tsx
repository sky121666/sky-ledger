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
  return (
    <BentoGrid>
      <div className={compact ? "col-span-12" : "col-span-7 max-md:col-span-12"}>
        <Skeleton className="h-[250px]" />
      </div>
      {!compact && (
        <div className="col-span-5 max-md:col-span-12">
          <Skeleton className="h-[250px]" />
        </div>
      )}
      <div className={compact ? "col-span-12" : "col-span-5 max-md:col-span-12"}>
        <Skeleton className="h-[210px]" />
      </div>
      {!compact && (
        <div className="col-span-7 max-md:col-span-12">
          <Skeleton className="h-[210px]" />
        </div>
      )}
    </BentoGrid>
  )
}
