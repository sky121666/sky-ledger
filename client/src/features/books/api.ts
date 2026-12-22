import { useLayoutEffect, useRef, useState } from "react"

export const kinds = { personal: "个人", family: "家庭", work: "工作", other: "其他" }
export const roles = { viewer: "只读", editor: "可记账" }
export type Member = {
  id: number
  name: string
  role: keyof typeof roles
  status: "pending" | "active" | "expired"
  created_at: string
  expires_at: string
}
export type Invitation = { member: Member; code: string }

export function useAction() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (e) {
      setError(e instanceof TypeError ? "连接中断，请联网后核对结果" : e instanceof Error ? e.message : String(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, run, error, clearError: () => setError("") }
}

// 快记可能由键盘或原生入口唤起。即使检查队列期间才打开，也不能刷新掉草稿。
const drafts = new Set<symbol>()
export function useBookDraft(dirty: boolean) {
  useLayoutEffect(() => {
    if (!dirty) return
    const id = Symbol()
    drafts.add(id)
    return () => { drafts.delete(id) }
  }, [dirty])
}

export function hasBookDraft() {
  return drafts.size > 0
}
