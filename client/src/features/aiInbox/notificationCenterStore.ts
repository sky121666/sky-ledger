import { useSyncExternalStore } from "react"

let drawerOpen = false
let unreadCount = 0
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function openNotificationCenter() {
  if (drawerOpen) return
  drawerOpen = true
  emit()
}

export function closeNotificationCenter() {
  if (!drawerOpen) return
  drawerOpen = false
  emit()
}

export function toggleNotificationCenter() {
  drawerOpen = !drawerOpen
  emit()
}

export function setNotificationUnreadCount(count: number) {
  const next = Math.max(0, Math.floor(count))
  if (unreadCount === next) return
  unreadCount = next
  emit()
}

export function useNotificationCenterOpen() {
  return useSyncExternalStore(subscribe, () => drawerOpen, () => false)
}

export function useNotificationUnreadCount() {
  return useSyncExternalStore(subscribe, () => unreadCount, () => 0)
}
