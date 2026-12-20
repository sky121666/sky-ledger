import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { notify } from "@/core"
import { Button, Field, Input, Select } from "@/components/ui"
import { discoverModels, type ModelDiscoveryKind, type ModelOption } from "./api"

export function AiModelField({
  providerId,
  baseUrl,
  apiKey,
  allowPrivateIP,
  kind,
  onKindChange,
  value,
  onChange,
  resetKey,
}: {
  providerId?: number
  baseUrl: string
  apiKey: string
  allowPrivateIP: boolean
  kind: ModelDiscoveryKind
  onKindChange: (kind: ModelDiscoveryKind) => void
  value: string
  onChange: (value: string) => void
  resetKey: number
}) {
  const [models, setModels] = useState<ModelOption[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => setModels([]), [baseUrl, kind, resetKey])

  async function loadModels() {
    if (!baseUrl.trim() || loading) return
    setLoading(true)
    try {
      const result = await discoverModels({ provider_id: providerId, base_url: baseUrl, api_key: apiKey, kind, allow_private_ip: allowPrivateIP })
      setModels(result.models)
      if (!value && result.models[0]) onChange(result.models[0].id)
      notify(result.models.length ? `已获取 ${result.models.length} 个模型` : "服务商没有返回可用模型")
    } catch (err) {
      notify(err instanceof Error ? err.message : "获取模型失败")
    } finally {
      setLoading(false)
    }
  }

  const selectedModel = models.some((model) => model.id === value) ? value : ""
  const modelOptions = models.map((model) => ({
    value: model.id,
    label: model.name && model.name !== model.id ? `${model.id} · ${model.name}` : model.id,
  }))
  return (
    <Field label="模型">
      <div className="flex gap-2">
        <Input required name="model" value={value} onChange={(e) => onChange(e.target.value)} placeholder="输入或获取模型" />
        <select
          aria-label="模型范围"
          value={kind}
          onChange={(e) => onKindChange(e.target.value as ModelDiscoveryKind)}
          className="h-10 shrink-0 rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-2 text-[12px] text-[var(--ink)] outline-none focus:border-[var(--accent)] max-md:h-11"
        >
          <option value="chat">文本</option>
          <option value="all">全部</option>
        </select>
        <Button type="button" variant="soft" loading={loading} disabled={!baseUrl.trim()} onClick={() => void loadModels()}>
          <RefreshCw size={14} />
          获取
        </Button>
      </div>
      {models.length > 0 && (
        <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
          服务商返回 {models.length} 个{kind === "all" ? "类型" : "文本"}模型。未出现在列表中的模型也可以手动填写。
        </p>
      )}
      {models.length > 0 && (
        <Select
          ariaLabel="已获取模型"
          value={selectedModel}
          onValueChange={onChange}
          options={modelOptions}
          placeholder={`从 ${models.length} 个模型中选择`}
        />
      )}
    </Field>
  )
}
