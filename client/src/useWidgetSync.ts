import { useEffect, useLayoutEffect, useRef } from "react"
import { monthISO, notify, useApiData } from "@/core"
import { isPrimaryBook } from "@/platform/bookSession"
import { native, syncWidgetBundle } from "@/platform/bridge"
import type { AuthStatus, WidgetsBundle } from "@/types/api"

export function useWidgetSession(locked: boolean, loading: boolean, status?: AuthStatus) {
  const owner = status?.authenticated && isPrimaryBook() ? status.user?.id : undefined
  const previous = useRef(owner)
  useLayoutEffect(() => {
    const warn = () => notify("清除桌面小组件金额失败，请稍后重试或手动移除小组件")
    window.addEventListener("widget-clear-failed", warn)
    return () => window.removeEventListener("widget-clear-failed", warn)
  }, [])
  // 先清除旧身份的快照，再允许新页面的 effect 写入。锁屏时不等待身份查询。
  useLayoutEffect(() => {
    const changed = previous.current && previous.current !== owner
    if (locked || (native && (changed || (!loading && !owner)))) void syncWidgetBundle(null)
    previous.current = owner
  }, [locked, loading, owner])
}

export function useWidgetSync(hidden: boolean, canShow: boolean) {
  const month = monthISO()
  const bundle = useApiData<WidgetsBundle>(native ? `widgets/bundle?month=${month}` : "")
  // 清空不依赖快照。只有明确允许显示时才使用当月数据，跳过上个月的占位值。
  const snapshot = hidden ? null : canShow && bundle?.month === month ? bundle : undefined
  useEffect(() => {
    if (native && snapshot !== undefined) void syncWidgetBundle(snapshot)
  }, [snapshot])
}
