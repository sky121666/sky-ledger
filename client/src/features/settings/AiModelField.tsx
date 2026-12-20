import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { notify } from "@/core"
import { Button, Field, Input } from "@/components/ui"
import { discoverModels, type ModelOption } from "./api"

export function AiModelField({
  providerId,
  baseUrl,
  apiKey,
  allowPrivateIP,
  value,
  onChange,
  resetKey,
}: {
  providerId?: number
  baseUrl: string
  apiKey: string
  allowPrivateIP: boolean
  value: string
  onChange: (value: string) => void
  resetKey: number
}) {
  const [models, setModels] = useState<ModelOption[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => setModels([]), [baseUrl, resetKey])

  async function loadModels() {
    if (!baseUrl.trim() || loading) return
    setLoading(true)
    try {
      const result = await discoverModels({ provider_id: providerId, base_url: baseUrl, api_key: apiKey, allow_private_ip: allowPrivateIP })
      setModels(result.models)
      if (!value && result.models[0]) onChange(result.models[0].id)
      notify(result.models.length ? `已获取 ${result.models.length} 个模型` : "服务商没有返回可用模型")
    } catch (err) {
      notify(err instanceof Error ? err.message : "获取模型失败")
    } finally {
      setLoading(false)
    }
  }

  const listId = "ai-model-list-" + (providerId ?? "new")
  return (
    <Field label="模型">
      <div className="flex gap-2">
        <Input required name="model" value={value} list={listId} onChange={(e) => onChange(e.target.value)} placeholder="输入或获取模型" />
        <Button type="button" variant="soft" loading={loading} disabled={!baseUrl.trim()} onClick={() => void loadModels()}>
          <RefreshCw size={14} />
          获取
        </Button>
      </div>
      {models.length > 0 && (
        <datalist id={listId}>
          {models.map((model) => <option key={model.id} value={model.id} label={model.name} />)}
        </datalist>
      )}
    </Field>
  )
}
