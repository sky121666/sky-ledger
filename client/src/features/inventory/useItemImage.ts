import { useEffect, useState, type RefObject } from "react"
import { currentBook, isBookMember, sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { getActiveSyncUser, request, server } from "@/platform/bridge"
import { buildScope, snapshotGeneration } from "@/platform/offlineStore"
import { MAX_ENCODED_IMAGE_BYTES } from "./imageUtils"

function imagePath(id?: number, url?: string) {
  if (!id || id < 1 || !Number.isSafeInteger(id) || typeof url !== "string") return ""
  const match = /^\/api\/v1\/(inventory\/items\/([1-9]\d*)\/image(?:\?v=[0-9a-f]{12})?)$/.exec(url)
  return match && match[2] === String(id) ? match[1] : ""
}

function scopeKey(path: string) {
  const user = getActiveSyncUser()
  if (!path || !user || isBookMember() || !sessionCurrent()) return ""
  const scope = buildScope(server(), user)
  return JSON.stringify([scope, currentBook().id, sessionVersion(), snapshotGeneration(scope), path])
}

// 卡片、编辑器和灯箱共享同一次请求。仅在仍有视图显示该图片时持有 Blob URL。
type ImageEntry = { refs: number; ready: Promise<string>; cancel: AbortController; src: string }
const active = new Map<string, ImageEntry>()

async function load(path: string, key: string, entry: ImageEntry) {
  const { signal } = entry.cancel
  try {
    const response = await request(path, "GET", undefined, undefined, undefined, { signal, redirect: "error" })
    const blob = await response.blob()
    if (signal.aborted || key !== scopeKey(path) || !blob.size || blob.size > MAX_ENCODED_IMAGE_BYTES ||
      !["image/png", "image/jpeg", "image/webp"].includes(blob.type)) return ""
    entry.src = URL.createObjectURL(blob)
    return entry.src
  } catch {
    // 过期由统一请求层处理。断网或没有图片时保留物品图标，不对每张图片弹出通知。
    return ""
  }
}

function acquire(path: string, key: string) {
  let entry = active.get(key)
  if (!entry) {
    entry = { refs: 0, ready: Promise.resolve(""), cancel: new AbortController(), src: "" }
    active.set(key, entry)
    entry.ready = load(path, key, entry)
  }
  entry.refs++
  return entry
}

function release(key: string, entry: ImageEntry) {
  if (--entry.refs) return
  active.delete(key)
  entry.cancel.abort()
  if (entry.src) URL.revokeObjectURL(entry.src)
}

export function useItemImage(id?: number, url?: string, card?: RefObject<HTMLElement | null>) {
  const path = imagePath(id, url)
  const key = scopeKey(path)
  const [photo, setPhoto] = useState<{ key: string; src: string }>()
  useEffect(() => {
    setPhoto(undefined)
    if (!key) return
    let entry: ImageEntry | undefined
    let observer: IntersectionObserver | undefined
    let closed = false
    function open() {
      if (closed || entry || scopeKey(path) !== key) return
      observer?.disconnect()
      entry = acquire(path, key)
      void entry.ready.then(src => {
        if (!closed && scopeKey(path) === key) setPhoto({ key, src })
      })
    }
    function close() {
      if (closed) return
      closed = true
      observer?.disconnect()
      if (entry) release(key, entry)
    }
    function expire() {
      close()
      setPhoto(undefined)
    }
    window.addEventListener("expired", expire)
    if (card?.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(rows => {
        if (rows.some(row => row.isIntersecting)) open()
      }, { rootMargin: "300px" })
      observer.observe(card.current)
    } else open()
    return () => {
      window.removeEventListener("expired", expire)
      close()
    }
  }, [path, key, card])
  return photo?.key === key ? photo.src : ""
}
