import { useState, type FormEvent } from "react"
import { Pencil, Plus, Sparkles } from "lucide-react"
import { notify, save, useApiList } from "@/core"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, Field, Input, ResponsiveModal, Switch } from "@/components/ui"
import { providers, testProvider, useDeleteEntry } from "./api"
import type { ModelDiscoveryKind } from "./api"
import { AiModelField } from "./AiModelField"

const PRESETS = [
  { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { name: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { name: "硅基流动", base_url: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-7B-Instruct" },
  { name: "通义千问", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { name: "Ollama", base_url: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b" },
]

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
      <Button size="sm" variant="soft" loading={busy} onClick={probe}>
        探测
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

export function AiProviderCard({ onConfigured }: { onConfigured?: () => void } = {}) {
  const rows = useApiList<AIProvider>(providers)
  const [editor, show] = useState<Partial<AIProvider>>()
  const [primary, setPrimary] = useState(false)
  const [allowDataUpload, setAllowDataUpload] = useState(false)
  const [allowPrivateIP, setAllowPrivateIP] = useState(false)
  const [baseURL, setBaseURL] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [model, setModel] = useState("")
  const [modelKind, setModelKind] = useState<ModelDiscoveryKind>("chat")
  const [formKey, setFormKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const remove = useDeleteEntry()

  function open(row?: AIProvider) {
    show(row ?? {})
    setPrimary(row?.is_default ?? false)
    setAllowDataUpload(row?.allow_data_upload ?? false)
    setAllowPrivateIP(row?.allow_private_ip ?? false)
    setBaseURL(row?.base_url ?? "")
    setApiKey("")
    setModel(row?.model ?? "")
    setModelKind("chat")
    setFormKey((k) => k + 1)
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    show((prev) => ({ ...prev, ...preset }))
    setBaseURL(preset.base_url)
    setModel(preset.model)
    setFormKey((k) => k + 1)
  }

  const close = () => show(undefined)
  const target = providers + (editor?.id ? "/" + editor.id : "")

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = {
      ...Object.fromEntries(new FormData(e.currentTarget)),
      is_default: primary,
      allow_data_upload: allowDataUpload,
      allow_private_ip: allowPrivateIP,
    }
    if (saving) return
    setSaving(true)
    void save(target, body, editor?.id ? "PUT" : "POST", () => {
      close()
      if (primary && allowDataUpload) onConfigured?.()
    }).finally(() => setSaving(false))
  }

  return (
    <>
      {!onConfigured && <BentoCard title="内置引擎">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold text-[var(--ink)]">本地中文解析</span>
                <Badge tone="accent">已就绪</Badge>
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--muted)]">金额 · 日期 · 收支分类</div>
            </div>
          </div>
          <Badge tone="neutral">外部失败自动回退</Badge>
        </div>
      </BentoCard>}
      <BentoCard
        title="外部模型"
        action={
          <Button variant="primary" size="sm" onClick={() => open()}>
            <Plus size={14} />
            新增
          </Button>
        }
      >
        <p className="mb-3 rounded-xl bg-[var(--warn-soft)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--warn)]">
          开启后，AI 快记和账单分类会把输入文本或图片发送给该服务商。连接 Magpie、Ollama 等本机服务时，还需单独允许内网地址。
        </p>
        {rows.length === 0 ? (
          <EmptyState
            kind="first-use"
            size="card"
            title="未配置外部服务商"
            action={<Button variant="ghost" size="sm" onClick={() => open()}>立即添加</Button>}
          />
        ) : (
          rows.map((row) => (
            <CleanRow
              key={row.id}
              title={
                <span className="inline-flex items-center gap-2">
                  <span>{row.name}</span>
                  {row.is_default && <Badge tone="accent">默认</Badge>}
                </span>
              }
              sub={[row.model, row.api_key_preview, row.allow_data_upload ? "允许发送账单" : "仅本地解析"].filter(Boolean).join(" · ")}
            >
              <Probe key={[row.id, row.base_url, row.model, row.api_key_preview].join(":")} id={row.id} />
              <Button variant="icon" size="icon-sm" aria-label={"编辑" + row.name} onClick={() => open(row)}>
                <Pencil size={15} />
              </Button>
            </CleanRow>
          ))
        )}
        {editor && (
          <ResponsiveModal title={(editor.id ? "编辑" : "新增") + "服务商"} onClose={close}>
            {!editor.id && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {PRESETS.map((preset) => (
                  <Button key={preset.name} variant="soft" size="sm" onClick={() => applyPreset(preset)}>
                    {preset.name}
                  </Button>
                ))}
              </div>
            )}
            <form key={formKey} className="grid gap-3" onSubmit={submit}>
              <Field label="名称">
                <Input required name="name" defaultValue={editor.name} />
              </Field>
              <Field label="服务地址">
                <Input required name="base_url" type="url" value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder="https://api.example.com/v1" />
              </Field>
              <AiModelField key={formKey} providerId={editor.id} baseUrl={baseURL} apiKey={apiKey} allowPrivateIP={allowPrivateIP} kind={modelKind} onKindChange={setModelKind} value={model} onChange={setModel} resetKey={formKey} />
              <Field label={editor.id ? "密钥（留空保留）" : "密钥"}>
                <Input name="api_key" type="password" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
              </Field>
              <CleanRow title="默认服务商">
                <Switch aria-label="默认服务商" checked={primary} onCheckedChange={setPrimary} />
              </CleanRow>
              <CleanRow title="允许发送账单内容" sub="关闭后只使用本地解析，不会调用该服务商">
                <Switch aria-label="允许发送账单内容" checked={allowDataUpload} onCheckedChange={setAllowDataUpload} />
              </CleanRow>
              <CleanRow title="允许访问本机或内网地址" sub="仅用于 Magpie、Ollama 等本地服务，高风险地址需明确授权">
                <Switch aria-label="允许访问本机或内网地址" checked={allowPrivateIP} onCheckedChange={setAllowPrivateIP} />
              </CleanRow>
              <div className="flex justify-end gap-2 pt-2">
                {editor.id && (
                  <Button disabled={saving} variant="danger" onClick={() => remove(target, editor.name ?? "", close)}>
                    删除
                  </Button>
                )}
                <Button loading={saving} type="submit" variant="primary">
                  保存
                </Button>
              </div>
            </form>
          </ResponsiveModal>
        )}
      </BentoCard>
    </>
  )
}
