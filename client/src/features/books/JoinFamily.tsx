import { useState } from "react"
import { UsersRound } from "lucide-react"
import { client } from "@/core"
import { Button, Field, Input } from "@/components/ui"
import { api, syncWidgetBundle } from "@/platform/bridge"
import { assertSession, sessionVersion } from "@/platform/bookSession"
import { clearSyncMemory } from "@/platform/syncQueue"
import { resetSessionDisplay } from "./sessionDisplay"
import { useAction } from "./api"

export function JoinFamily() {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState("")
  const { busy, error, run } = useAction()

  async function join() {
    if (!code.trim()) throw Error("请输入邀请码")
    const { user, book } = await api("books/join", "POST", { code: code.trim() })
    const version = sessionVersion()
    resetSessionDisplay()
    setCode("")
    clearSyncMemory()
    await client.cancelQueries()
    client.removeQueries({ predicate: q => q.queryKey[0] !== "status" })
    await syncWidgetBundle(null)
    assertSession(version)
    client.setQueryData(["status"], { initialized: true, authenticated: true, user, book })
  }

  return (
    <div className="mt-4 border-t border-[var(--edge)] pt-3">
      <Button className="w-full" aria-expanded={open} variant="ghost" disabled={busy}
        onClick={() => { setOpen(!open); setCode("") }}>
        <UsersRound size={16} />{open ? "收起家庭邀请" : "加入家庭账本"}
      </Button>
      {open && (
        <form className="mt-2 grid gap-3" onSubmit={event => { event.preventDefault(); void run(join) }}>
          <Field label="家庭邀请码">
            <Input required type="password" autoComplete="off" disabled={busy} value={code}
              placeholder="请粘贴一次性邀请码" onChange={e => setCode(e.target.value)} />
          </Field>
          <p className="text-xs leading-relaxed text-[var(--muted)]">登录有效期为 30 天。退出后再次加入需要新的邀请。</p>
          {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
          <Button type="submit" variant="primary" loading={busy} disabled={!code.trim()}>使用邀请码登录</Button>
        </form>
      )}
    </div>
  )
}
