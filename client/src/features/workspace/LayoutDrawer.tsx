import { useState } from "react"
import { SlidersHorizontal } from "lucide-react"
import { Button, ResponsiveModal } from "@/components/ui"
import { WidgetLayoutList } from "@/features/widgetLayout"

export function Layout() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="soft" size="sm" className="h-9 max-md:h-10 rounded-[var(--radius-slot)]" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={14} />
        <span>布局</span>
      </Button>
      {open && (
        <ResponsiveModal title="首页布局" onClose={() => setOpen(false)}>
          <WidgetLayoutList />
        </ResponsiveModal>
      )}
    </>
  )
}
