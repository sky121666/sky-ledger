import { useEffect, useRef, useState, type PointerEvent } from "react"
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react"
import { CleanRow } from "@/components/bento"
import { Button, Switch } from "@/components/ui"
import { useApp } from "@/core"
import type { WidgetId } from "@/types/api"
import { ALL_WIDGET_IDS, WIDGET_TITLES } from "./widgets"

type Drag = {
  pointer: number
  from: number
  start: number
  centers: number[]
  reduced: boolean
  dy: number
  gap: number
}

function position(drag: Drag, y: number) {
  const dy = y - drag.start
  const center = drag.centers[drag.from] + dy
  const gap = drag.centers.filter((mid) => mid < center || (dy > 0 && mid === center)).length
  return { ...drag, dy, gap }
}

function rowStyle(drag: Drag | null, index: number) {
  if (!drag || drag.reduced) return
  const { from, dy, gap } = drag
  if (index === from) {
    return {
      transform: `translate3d(0, ${dy}px, 0) scale(0.97)`,
      background: "var(--card)",
      boxShadow: "var(--shadow-pop)",
      zIndex: 2,
    }
  }
  const above = index < gap
  const skipped = above ? index < from && from < gap : gap <= from && from < index
  const n = (above ? gap - index - 1 : index - gap) - Number(skipped)
  const offset = (above ? -7 : 7) * 0.7 ** n
  return {
    transform: `translate3d(0, ${offset}px, 0)`,
    transition: "transform 240ms var(--ease-out-strong)",
    transitionDelay: `${24 * n}ms`,
  }
}

export function WidgetLayoutList() {
  const { prefs, update } = useApp()
  const ids = prefs.bento_widgets
  const ordered: WidgetId[] = [...ids, ...ALL_WIDGET_IDS.filter((k) => !ids.includes(k))]

  const list = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const pointer = drag?.pointer

  useEffect(() => {
    if (pointer === undefined) return
    function cancel(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setDrag(null)
    }
    window.addEventListener("keydown", cancel, true)
    return () => window.removeEventListener("keydown", cancel, true)
  }, [pointer])

  function begin(event: PointerEvent, from: number) {
    if (drag || !event.isPrimary || event.button !== 0 || !list.current) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const centers = Array.from(list.current.children).slice(0, ids.length).map((row) => {
      const rect = row.getBoundingClientRect()
      return rect.top + rect.height / 2
    })
    setDrag({
      pointer: event.pointerId, from, centers, start: event.clientY, dy: 0, gap: from,
      reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    })
  }

  function drop(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return
    const { gap, from } = position(drag, event.clientY)
    const target = gap > from ? gap - 1 : gap
    setDrag(null)
    if (target !== from) move(from, target - from)
  }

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
    <div
      ref={list}
      className="flex flex-col"
      onPointerMove={(event) => {
        if (drag && event.pointerId === pointer) setDrag(position(drag, event.clientY))
      }}
      onPointerUp={drop}
      onPointerCancel={(event) => { if (event.pointerId === pointer) setDrag(null) }}
      onLostPointerCapture={(event) => { if (event.pointerId === pointer) setDrag(null) }}
    >
      {ordered.map((id, i) => {
        const enabled = ids.includes(id)
        const handle = enabled ? (
          <span
            aria-hidden="true"
            data-vaul-no-drag
            className="grid h-9 w-7 shrink-0 touch-none cursor-grab select-none place-items-center text-[var(--muted)] opacity-55 active:cursor-grabbing"
            onPointerDown={(event) => begin(event, i)}
          >
            <GripVertical size={17} />
          </span>
        ) : (
          <span aria-hidden="true" className="block h-9 w-7 shrink-0" />
        )
        return (
          <div key={id} className="relative border-b border-[var(--edge)] last:border-b-0">
            {enabled && [i, ...(i === ids.length - 1 ? [i + 1] : [])].map((gap) => (
              <span
                key={gap}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 z-[3] h-[1.5px] origin-center transition-transform duration-200 motion-reduce:transition-none"
                style={{
                  top: gap === i ? 0 : "100%",
                  background: "color-mix(in srgb, var(--ink) 16%, transparent)",
                  transform: drag?.gap === gap ? "scaleX(1)" : "scaleX(0)",
                }}
              />
            ))}
            <div className="relative rounded-xl" style={enabled ? rowStyle(drag, i) : undefined}>
              <CleanRow icon={handle} title={WIDGET_TITLES[id]}>
                {enabled && (
                  <div className="flex items-center gap-0.5">
                    <Button
                      variant="icon"
                      size="icon-sm"
                      className="opacity-50 hover:opacity-100"
                      aria-label={`上移${WIDGET_TITLES[id]}`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp size={15} />
                    </Button>
                    <Button
                      variant="icon"
                      size="icon-sm"
                      className="opacity-50 hover:opacity-100"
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
            </div>
          </div>
        )
      })}
    </div>
  )
}
