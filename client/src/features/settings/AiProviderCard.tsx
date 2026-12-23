import { useState } from "react"
import { Pencil, Plus, Sparkles } from "lucide-react"
import { notify, useApiList } from "@/core"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Button, EmptyState } from "@/components/ui"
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

export function AiProviderCard({ onConfigured }: { onConfigured?: () => void } = {}) {
  const rows = useApiList<AIProvider>(providers)
  const [editor, show] = useState<Partial<AIProvider>>()
  return (
    <>
      {!onConfigured && <BentoCard title="内置引擎">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-slot)] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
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
          <Button variant="primary" size="sm" onClick={() => show({})}>
            <Plus size={14} />
            新增
          </Button>
        }
      >
        <p className="mb-3 rounded-[var(--radius-slot)] bg-[var(--warn-soft)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--warn)]">
          开启后，AI 快记和账单分类会把输入文本或图片发送给该服务商。连接 Magpie、Ollama 等本机服务时，还需单独允许内网地址。
        </p>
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
    </>
  )
}
