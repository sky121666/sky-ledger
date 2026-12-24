import { useState } from "react"
import { Plus } from "lucide-react"
import { Button, ResponsiveModal } from "@/components/ui"
import { LibraryManager } from "./LibraryManager"

export function TemplatesModal({ mode, close }: {
  mode: "templates" | "recurring"
  close: () => void
}) {
  const [creating, setCreating] = useState(false)
  return <LibraryManager mode={mode} creating={creating} setCreating={setCreating} renderFrame={(content) => (
    <ResponsiveModal title={mode === "templates" ? "记账模板" : "周期记账"} onClose={close}>
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          <Plus size={14} />
          <span>新建</span>
        </Button>
      </div>
      {content}
    </ResponsiveModal>
  )} />
}
