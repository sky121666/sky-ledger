import { useState } from "react"
import { Pencil, Plus } from "lucide-react"
import { notify, useApiList } from "@/core"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState, HelpTip } from "@/components/ui"
import { providers, testProvider } from "./api"
import { AiProviderModal } from "./AiProviderModal"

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

export function AiProviderCard({ onConfigured, inlineModal = false }: { onConfigured?: () => void; inlineModal?: boolean } = {}) {
  const rows = useApiList<AIProvider>(providers)
  const [editor, show] = useState<Partial<AIProvider>>()
  if ((onConfigured || inlineModal) && editor) {
    return <AiProviderModal inline editor={editor} close={() => show(undefined)} onConfigured={onConfigured} />
  }
  return (
    <BentoCard
      title={
        <span className="inline-flex items-center gap-1.5">
          <span>外部模型</span>
          <HelpTip label="外部模型与隐私说明">
            开启后，AI 快记与账单分类会把输入文本或图片发送给该服务商。连接 Magpie、Ollama 等本机服务时需单独允许内网地址；连接 Magpie 时可开启「隐私脱敏」自动打码。
          </HelpTip>
        </span>
      }
      action={
        <Button variant="primary" size="sm" onClick={() => show({})}>
          <Plus size={14} />
          新增
        </Button>
      }
    >
      <p className="mb-2.5 text-[12px] text-[var(--muted)]">未配置或失败时自动回退本地中文解析</p>
      {rows.length === 0 ? (
        <EmptyState
          kind="first-use"
          size="card"
          title="未配置外部服务商"
          action={<Button variant="ghost" size="sm" onClick={() => show({})}>立即添加</Button>}
        />
      ) : (
        rows.map((row) => (
          <CleanRow
            key={row.id}
            title={
              <span className="inline-flex items-center gap-2">
                <span>{row.name}</span>
                {row.is_default && <Badge tone="accent">默认</Badge>}
                {row.is_vision && <Badge tone="neutral">视觉</Badge>}
              </span>
            }
            sub={[row.model, row.api_key_preview, row.allow_data_upload ? "允许发送账单" : "仅本地解析"].filter(Boolean).join(" · ")}
          >
            <Probe key={[row.id, row.base_url, row.model, row.api_key_preview].join(":")} id={row.id} />
            <Button variant="icon" size="icon-sm" aria-label={"编辑" + row.name} onClick={() => show(row)}>
              <Pencil size={15} />
            </Button>
          </CleanRow>
        ))
      )}
      {editor && <AiProviderModal editor={editor} close={() => show(undefined)} onConfigured={onConfigured} />}
    </BentoCard>
  )
}
