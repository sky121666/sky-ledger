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
  const [feedback, setFeedback] = useState<{ tone: "warn" | "danger"; text: string } | null>(null)
  useEffect(() => {
    setModels([])
    setFeedback(null)
  }, [baseUrl, kind, resetKey])

  async function loadModels() {
    if (!baseUrl.trim() || loading) return
    setLoading(true)
    setFeedback(null)
    try {
      const result = await discoverModels({ provider_id: providerId, base_url: baseUrl, api_key: apiKey, kind, allow_private_ip: allowPrivateIP })
      setModels(result.models)
      if (!value && result.models[0]) onChange(result.models[0].id)
      if (!result.models.length) setFeedback({ tone: "warn", text: "服务商没有返回可用模型，请确认服务商状态或手动填写模型。" })
      notify(result.models.length ? `已获取 ${result.models.length} 个模型` : "服务商没有返回可用模型")
    } catch (err) {
      const message = err instanceof Error ? err.message : "获取模型失败"
      setFeedback({ tone: "danger", text: message })
      notify(message)
    } finally {
      setLoading(false)
    }
  }

  const selectedModel = models.some((model) => model.id === value) ? value : ""
  const modelOptions = models.map((model) => ({
    value: model.id,
    label: model.name && model.name !== model.id ? `${model.id} · ${model.name}` : model.id,
  }))
  const manuallyEntered = models.length > 0 && Boolean(value.trim()) && !selectedModel
  return (
    <Field label="模型">
      <div className="flex min-w-0 flex-wrap gap-2">
        <Input className="min-w-0 flex-1 max-[360px]:basis-full" required name="model" value={value} onChange={(e) => onChange(e.target.value)} placeholder="输入或获取模型" />
        <Select
          ariaLabel="模型范围"
          value={kind}
          onValueChange={(next) => onKindChange(next as ModelDiscoveryKind)}
          options={[{ value: "chat", label: "文本模型" }, { value: "all", label: "全部类型" }]}
          className="w-[96px] shrink-0 px-2 text-[12px] max-[360px]:ml-auto"
        />
        <Button type="button" variant="soft" loading={loading} disabled={!baseUrl.trim()} onClick={() => void loadModels()}>
          <RefreshCw size={14} />
          获取
        </Button>
      </div>
      {models.length > 0 && (
        <p className="text-[11.5px] leading-relaxed text-[var(--muted)]">
          服务商返回 {models.length} 个{kind === "all" ? "全部类型" : "文本"}模型。{kind === "all" ? "其中可能包含不适合账单分类的模型。" : ""}未出现在列表中的模型也可以手动填写。
        </p>
      )}
      {manuallyEntered && (
        <p className="text-[11.5px] leading-relaxed text-[var(--warn)]">当前模型未出现在本次返回列表中，仍可手动保存。</p>
      )}
      {feedback && (
        <p role={feedback.tone === "danger" ? "alert" : "status"} className={`text-[11.5px] leading-relaxed ${feedback.tone === "danger" ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>
          {feedback.text}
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
