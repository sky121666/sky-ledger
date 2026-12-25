import { Link } from "react-router-dom"
import { ArrowRight, Sparkles } from "lucide-react"
import { useApp, useApiList } from "@/core"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, Switch, buttonVariants } from "@/components/ui"
import { providers } from "./api"

export function AiAutomationCard() {
  const { prefs, update } = useApp()
  const rows = useApiList<AIProvider>(providers)
  const externalReady = rows.some((row) => row.is_default && row.allow_data_upload)

  return (
    <BentoCard
      title="AI 自动化"
      action={
        <Badge tone={externalReady ? "accent" : "neutral"}>
          {externalReady ? "外部模型就绪" : "本地智能模式"}
        </Badge>
      }
    >
      <p className="mb-2 text-[12px] leading-relaxed text-[var(--muted)]">
        开启后，分析未分类或高频商户时可自动归类并沉淀规则，减少人工维护分类与规则的时间。
      </p>
      <CleanRow
        title="AI 自动分析归类"
        sub="在规则分析时优先调用默认外部模型；未授权或失败时自动回退本地智能引擎"
      >
        <Switch
          aria-label="AI 自动分析归类"
          checked={Boolean(prefs.ai_auto_classify)}
          onCheckedChange={(ai_auto_classify) => update({ ai_auto_classify })}
        />
      </CleanRow>
      <CleanRow
        title="允许 AI 自动创建分类"
        sub="现有分类无法覆盖时，允许建议并一键创建缺失的收支分类与图标"
      >
        <Switch
          aria-label="允许 AI 自动创建分类"
          checked={Boolean(prefs.ai_auto_create_category)}
          onCheckedChange={(ai_auto_create_category) => update({ ai_auto_create_category })}
        />
      </CleanRow>
      <CleanRow
        title="自动沉淀商户规则"
        sub="分析归类应用时默认勾选保存为商户分类规则，后续同类记账自动匹配"
      >
        <Switch
          aria-label="自动沉淀商户规则"
          checked={Boolean(prefs.ai_auto_create_rules)}
          onCheckedChange={(ai_auto_create_rules) => update({ ai_auto_create_rules })}
        />
      </CleanRow>
      <div className="mt-3 flex justify-end border-t border-[var(--edge)] pt-3">
        <Link to="/tools/rules" className={buttonVariants({ variant: "soft", size: "sm", className: "no-underline" })}>
          <Sparkles size={14} />
          前往 AI 分析归类
          <ArrowRight size={14} />
        </Link>
      </div>
    </BentoCard>
  )
}
