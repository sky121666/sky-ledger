import { useState } from "react"
import { SlidersHorizontal } from "lucide-react"
import { Button, ResponsiveModal } from "@/components/ui"
import { WidgetLayoutList } from "./WidgetReorderList"

export { WidgetLayoutList }

export function Layout() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="soft" size="sm" onClick={() => setOpen(true)}>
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
