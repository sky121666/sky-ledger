import { useRef, useState } from "react"

export type ChartRange = [number, number]

export function useChartDrag({
  left, right, bottom, width, height, indexAt,
  selectedRange, onHoverIndex, onSelectRange,
}: {
  left: number
  right: number
  bottom: number
  width: number
  height: number
  indexAt: (px: number) => number
  selectedRange?: ChartRange | null
  onHoverIndex: (index: number) => void
  onSelectRange?: (range: ChartRange | null) => void
}) {
  const [dragging, setDragging] = useState(false)
  const anchor = useRef(-1)
  const moved = useRef(false)

  function pointIndex(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - rect.left) * width / (rect.width || width)
    const py = (event.clientY - rect.top) * height / (rect.height || height)
    return px >= left && px <= right && py >= 8 && py <= bottom ? indexAt(px) : -1
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const idx = pointIndex(event)
    onHoverIndex(idx)
    if (!onSelectRange || idx < 0) return
    anchor.current = idx
    moved.current = false
    setDragging(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const idx = pointIndex(event)
    if (anchor.current >= 0 && onSelectRange) {
      const clamped = idx >= 0 ? idx : indexAt((event.clientX - event.currentTarget.getBoundingClientRect().left) * width / (event.currentTarget.getBoundingClientRect().width || width))
      if (clamped !== anchor.current) {
        moved.current = true
        onSelectRange([Math.min(anchor.current, clamped), Math.max(anchor.current, clamped)])
      }
      return
    }
    onHoverIndex(idx)
  }

  function finishDrag() {
    if (anchor.current >= 0 && !moved.current && selectedRange && onSelectRange) {
      onSelectRange(null)
    }
    anchor.current = -1
    moved.current = false
    setDragging(false)
  }

  return {
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: () => { finishDrag(); onHoverIndex(-1) },
      onPointerLeave: () => { if (anchor.current < 0) onHoverIndex(-1) },
    },
  }
}
