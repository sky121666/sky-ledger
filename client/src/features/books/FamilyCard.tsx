import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Copy, UserPlus } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, Button, Field, Input, SegmentedControl, useConfirm } from "@/components/ui"
import { api } from "@/platform/bridge"
import { currentBook } from "@/platform/bookSession"
import { roles, useAction, useBookDraft, type Invitation, type Member } from "./api"

const statuses = { pending: "待加入", active: "已加入", expired: "已过期" }

export function FamilyCard() {
  const members = useQuery({
    queryKey: ["books/members", currentBook().id],
    queryFn: () => api("books/members") as Promise<{ items: Member[] }>,
    gcTime: 0, staleTime: 0, refetchOnWindowFocus: true, networkMode: "always",
  })
  const ask = useConfirm()
  const [name, setName] = useState("")
  const [role, setRole] = useState<Member["role"]>("viewer")
  const [invitation, setInvitation] = useState<Invitation>()
  const [copyHint, setCopyHint] = useState("")
  const { busy, run, error } = useAction()
  useBookDraft(!!name.trim() || !!invitation || busy)

  async function invite() {
    if (!name.trim()) throw Error("请输入成员称呼")
    const result = await api("books/invites", "POST", { name: name.trim(), role }) as Invitation
    setName("")
    setRole("viewer")
    setCopyHint("")
    setInvitation(result)
    await members.refetch()
  }

  async function change(member: Member, remove = false) {
    const next = member.role === "viewer" ? "editor" : "viewer"
    const action = remove ? member.status === "pending" ? "撤销邀请" : "移除成员" : "改为" + roles[next]
    const ok = await ask({
      title: `${action}？`, destructive: remove, confirmLabel: action,
      description: remove ? `「${member.name}」的邀请或登录将立即失效。已记的流水会保留。`
        : `「${member.name}」${next === "editor" ? "可以查看账本并新增交易，不能修改或删除。" : "只能查看账本，无法新增交易。"}`,
    })
    if (!ok) return
    await api(`books/members/${member.id}`, remove ? "DELETE" : "PUT", remove ? undefined : { role: next })
    if (remove && invitation?.member.id === member.id) setInvitation(undefined)
    await members.refetch()
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopyHint("已复制，请私下分享给受邀人")
    } catch { setCopyHint("请选中上方邀请码，手动复制") }
  }

  return (
    <BentoCard title="家庭成员" action={<Button size="sm" onClick={() => void members.refetch()} loading={members.isFetching}>刷新成员</Button>}>
      <div className="grid gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {invitation ? (
          <section aria-label="一次性邀请码" className="grid min-w-0 content-start gap-2 rounded-xl bg-[var(--slot)] p-3">
            <strong className="break-all text-sm">给{invitation.member.name}的邀请码</strong>
            <code className="select-all break-all text-sm">{invitation.code}</code>
            <p className="text-xs leading-relaxed text-[var(--muted)]">仅显示一次，24 小时内有效。成员可在登录页选择「加入家庭账本」。</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => void copy(invitation.code)}><Copy size={15} />复制邀请码</Button>
              <Button onClick={() => setInvitation(undefined)}>完成</Button>
            </div>
            {copyHint && <span role="status" className="text-xs">{copyHint}</span>}
          </section>
        ) : (
          <form className="grid min-w-0 content-start gap-3" onSubmit={e => { e.preventDefault(); void run(invite) }}>
            <Field label="成员称呼">
              <Input value={name} onChange={e => setName(e.target.value)} required maxLength={40} disabled={busy} placeholder="输入家人的称呼" />
            </Field>
            <SegmentedControl items={roles} value={role} onChange={setRole} />
            <p className="text-xs leading-relaxed text-[var(--muted)]">成员能查看全部账户与流水。可记账成员还能新增交易，不能修改或删除。</p>
            <Button type="submit" variant="primary" disabled={!name.trim() || busy}><UserPlus size={16} />生成邀请码</Button>
          </form>
        )}
        <div>
          {members.isPending && <p role="status">正在加载成员…</p>}
          {members.error && <p role="alert" className="text-sm text-[var(--danger)]">{members.error.message}</p>}
          {members.data && !members.data.items?.length && <p className="text-sm text-[var(--muted)]">暂无家庭成员</p>}
          {members.data?.items?.map(member => (
            <div key={member.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] py-3 last:border-0">
              <div className="min-w-0 space-y-1">
                <div className="break-all text-sm font-medium">{member.name}</div>
                <div className="flex gap-2"><Badge>{statuses[member.status]}</Badge><Badge tone="accent">{roles[member.role]}</Badge></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {member.status !== "expired" && <Button size="sm" disabled={busy} onClick={() => void run(() => change(member))}>
                  {member.role === "viewer" ? "改为可记账" : "改为只读"}
                </Button>}
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void run(() => change(member, true))}>
                  {member.status === "pending" ? "撤销邀请" : "移除成员"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-[var(--danger)]" role="alert">{error}</p>}
    </BentoCard>
  )
}
