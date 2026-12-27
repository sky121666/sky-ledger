import { useState, type FormEvent } from "react"
import { save } from "@/core"
import type { AIProvider } from "@/types/api"
import { CleanRow } from "@/components/bento"
import { Button, Field, Input, ResponsiveModal, Switch } from "@/components/ui"
import { providers, useDeleteEntry, type ModelDiscoveryKind } from "./api"
import { AiModelField } from "./AiModelField"

const PRESETS = [
  { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { name: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { name: "硅基流动", base_url: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-7B-Instruct" },
  { name: "通义千问", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { name: "Ollama", base_url: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b" },
  { name: "Magpie", base_url: "http://127.0.0.1:3425/v1", model: "" },
]

export function AiProviderModal({ editor, close, onConfigured, inline = false }: {
  editor: Partial<AIProvider>
  close: () => void
  onConfigured?: () => void
  inline?: boolean
}) {
  const [name, setName] = useState(editor.name ?? "")
  const [primary, setPrimary] = useState(editor.is_default ?? false)
  const [vision, setVision] = useState(editor.is_vision ?? false)
  const [allowDataUpload, setAllowDataUpload] = useState(editor.allow_data_upload ?? false)
  const [allowPrivateIP, setAllowPrivateIP] = useState(editor.allow_private_ip ?? false)
  const [baseURL, setBaseURL] = useState(editor.base_url ?? "")
  const [apiKey, setApiKey] = useState("")
  const [model, setModel] = useState(editor.model ?? "")
  const [modelKind, setModelKind] = useState<ModelDiscoveryKind>("chat")
  const [formKey, setFormKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const remove = useDeleteEntry()

  function applyPreset(preset: (typeof PRESETS)[number]) {
    setName(preset.name)
    setBaseURL(preset.base_url)
    setModel(preset.model)
    setFormKey((k) => k + 1)
  }

  const target = providers + (editor.id ? "/" + editor.id : "")

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = {
      ...Object.fromEntries(new FormData(e.currentTarget)),
      is_default: primary,
      is_vision: vision,
      allow_data_upload: allowDataUpload,
      allow_private_ip: allowPrivateIP,
    }
    if (saving) return
    setSaving(true)
    void save(target, body, editor.id ? "PUT" : "POST", () => {
      close()
      if (primary && allowDataUpload) onConfigured?.()
    }).finally(() => setSaving(false))
  }

  const title = (editor.id ? "编辑" : "新增") + "服务商"
  const bodyContent = (
    <>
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
          <Input required name="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="服务地址">
          <Input required name="base_url" type="url" value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder="https://api.example.com/v1" />
        </Field>
        <AiModelField key={formKey} providerId={editor.id} baseUrl={baseURL} apiKey={apiKey} allowPrivateIP={allowPrivateIP} kind={modelKind} onKindChange={setModelKind} value={model} onChange={setModel} resetKey={formKey} />
        <Field label={editor.id ? "密钥（留空保留）" : "密钥"}>
          <Input name="api_key" type="password" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </Field>
        <CleanRow title="默认服务商" sub="用于文本记账、查账与归类">
          <Switch aria-label="默认服务商" checked={primary} onCheckedChange={setPrimary} />
        </CleanRow>
        <CleanRow title="视觉模型（可选）" sub="用于支付截图与拍包装识别，未设时复用默认服务商">
          <Switch aria-label="视觉模型" checked={vision} onCheckedChange={setVision} />
        </CleanRow>
        <CleanRow title="允许发送账单内容" sub="开启后 AI 才能分析你输入的账单文本或截图">
          <Switch aria-label="允许发送账单内容" checked={allowDataUpload} onCheckedChange={setAllowDataUpload} />
        </CleanRow>
        <CleanRow className="rounded-[var(--radius-slot)] bg-[var(--slot)] px-3" title="允许访问本机或内网地址" sub="仅用于 Magpie、Ollama 等本地服务">
          <Switch aria-label="允许访问本机或内网地址" checked={allowPrivateIP} onCheckedChange={setAllowPrivateIP} />
        </CleanRow>
        <div className="flex justify-end gap-2 pt-2">
          {inline && (
            <Button disabled={saving} variant="ghost" onClick={close}>
              返回列表
            </Button>
          )}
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
    </>
  )
  if (inline) {
    return (
      <div className="grid gap-2">
        <div className="flex items-center justify-between border-b border-[var(--edge)] pb-2">
          <h3 className="text-[14.5px] font-semibold text-[var(--ink)]">{title}</h3>
          <Button variant="ghost" size="sm" onClick={close}>返回</Button>
        </div>
        {bodyContent}
      </div>
    )
  }
  return (
    <ResponsiveModal title={title} onClose={close}>
      {bodyContent}
    </ResponsiveModal>
  )
}
