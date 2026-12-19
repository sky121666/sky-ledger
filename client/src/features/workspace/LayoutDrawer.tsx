import { useState } from "react"
import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react"
import { CleanRow } from "@/components/bento"
import { Button, ResponsiveModal, Switch } from "@/components/ui"
import { useApp } from "@/core"
import type { WidgetId } from "@/types/api"
import { ALL_WIDGET_IDS, WIDGET_TITLES } from "./api"

export function Layout() {
  const { prefs, update } = useApp()
  const [open, setOpen] = useState(false)
  const ids = prefs.bento_widgets
  const ordered: WidgetId[] = [...ids, ...ALL_WIDGET_IDS.filter((k) => !ids.includes(k))]

  function move(index: number, delta: number) {
    const next = ids.slice()
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(index + delta, 0, moved)
    update({ bento_widgets: next })
  }

  function toggle(id: WidgetId, checked: boolean) {
    const next = checked ? [...ids, id] : ids.filter((x) => x !== id)
    update({ bento_widgets: next })
  }

  return (
    <>
      <Button variant="soft" size="sm" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={14} />
        <span>布局</span>
      </Button>
      {open && (
        <ResponsiveModal title="首页布局" onClose={() => setOpen(false)}>
          <div className="flex flex-col">
            {ordered.map((id, i) => {
              const enabled = ids.includes(id)
              return (
                <CleanRow key={id} title={WIDGET_TITLES[id]}>
                  {enabled && (
                    <div className="flex items-center gap-0.5">
                      <Button
                        variant="icon"
                        size="icon-sm"
                        aria-label={`上移${WIDGET_TITLES[id]}`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <ChevronUp size={15} />
                      </Button>
                      <Button
                        variant="icon"
                        size="icon-sm"
                        aria-label={`下移${WIDGET_TITLES[id]}`}
                        disabled={i === ids.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ChevronDown size={15} />
                      </Button>
                    </div>
                  )}
                  <Switch
                    aria-label={WIDGET_TITLES[id]}
                    checked={enabled}
                    onCheckedChange={(checked) => toggle(id, checked)}
                  />
                </CleanRow>
              )
            })}
          </div>
        </ResponsiveModal>
      )}
    </>
  )
}
