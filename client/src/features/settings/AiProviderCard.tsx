import { useState, type FormEvent } from "react"
import { Pencil, Plus } from "lucide-react"
import { notify, save, useApiList } from "@/core"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, Field, Input, ResponsiveModal, Switch } from "@/components/ui"
import { providers, testProvider, useDeleteEntry } from "./api"

function Probe({ id }: { id: number }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof testProvider>>>()
  const [busy, setBusy] = useState(false)
  async function probe() {
    setBusy(true)
    setResult(undefined)
    try {
      const response = await testProvider(id)
      setResult(response)
      if (!response.ok) notify("探测失败 " + response.message)
    } catch {
      notify("探测失败")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="soft" disabled={busy} onClick={probe}>
        {busy ? "探测中" : "探测"}
      </Button>
      {result && (
        <Badge tone={result.ok ? "accent" : "danger"}>
          {result.ok ? "" : "失败 "}
          {result.latency_ms} ms
        </Badge>
      )}
    </div>
  )
}
export function AiProviderCard() {
  const rows = useApiList<AIProvider>(providers)
  const [editor, show] = useState<Partial<AIProvider>>()
  const [primary, setPrimary] = useState(false)
  const remove = useDeleteEntry()
  function open(row?: AIProvider) {
    show(row ?? {})
    setPrimary(row?.is_default ?? false)
  }
  const close = () => show(undefined)
  const target = providers + (editor?.id ? "/" + editor.id : "")
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = { ...Object.fromEntries(new FormData(e.currentTarget)), is_default: primary }
    void save(target, body, editor?.id ? "PUT" : "POST", close)
  }
  return (
    <BentoCard
      span={6}
      title="AI 服务商"
      action={
        <Button size="sm" onClick={() => open()}>
          <Plus size={14} />
          新增
        </Button>
      }
    >
      {rows.length === 0 && (
        <p className="py-10 text-center text-[13px] text-[var(--muted)]">默认启用内置本地中文解析</p>
      )}
      {rows.map((row) => (
        <CleanRow
          key={row.id}
          title={
            <>
              {row.name} {row.is_default && <Badge tone="accent">默认</Badge>}
            </>
          }
          sub={[row.model, row.api_key_preview].filter(Boolean).join(" · ")}
        >
          <Probe key={[row.id, row.base_url, row.model, row.api_key_preview].join(":")} id={row.id} />
          <Button variant="icon" size="icon-sm" aria-label={"编辑" + row.name} onClick={() => open(row)}>
            <Pencil size={15} />
          </Button>
        </CleanRow>
      ))}
      {editor && (
        <ResponsiveModal title={(editor.id ? "编辑" : "新增") + "服务商"} onClose={close}>
          <form className="grid gap-3" onSubmit={submit}>
            <Field label="名称">
              <Input required name="name" defaultValue={editor.name} />
            </Field>
            <Field label="服务地址">
              <Input required name="base_url" type="url" defaultValue={editor.base_url} />
            </Field>
            <Field label="模型">
              <Input required name="model" defaultValue={editor.model} />
            </Field>
            <Field label={editor.id ? "密钥（留空保留）" : "密钥"}>
              <Input name="api_key" type="password" autoComplete="new-password" />
            </Field>
            <CleanRow title="默认服务商">
              <Switch aria-label="默认服务商" checked={primary} onCheckedChange={setPrimary} />
            </CleanRow>
            <div className="flex justify-end gap-2 pt-2">
              {editor.id && (
                <Button variant="danger" onClick={() => remove(target, editor.name ?? "", close)}>
                  删除
                </Button>
              )}
              <Button type="submit" variant="primary">
                保存
              </Button>
            </div>
          </form>
        </ResponsiveModal>
      )}
    </BentoCard>
  )
}
