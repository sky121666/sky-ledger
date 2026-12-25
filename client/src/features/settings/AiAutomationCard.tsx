import { Link } from "react-router-dom"
import { ArrowRight, Sparkles } from "lucide-react"
import { useApp, useApiList } from "@/core"
import { isBookMember } from "@/platform/bookSession"
import type { AIProvider } from "@/types/api"
import { BentoCard, CleanRow } from "@/components/bento"
import { Badge, HelpTip, Switch, buttonVariants } from "@/components/ui"
import { providers } from "./api"

export function AiAutomationCard() {
  const { prefs, update } = useApp()
  const member = isBookMember()
  const rows = useApiList<AIProvider>(providers)
  const externalReady = rows.some((row) => row.is_default && row.allow_data_upload)

  return (
    <BentoCard
      title={
        <span className="inline-flex items-center gap-1.5">
          <span>AI 自动化</span>
          <HelpTip label="AI 自动化说明">
            分析未分类或高频商户时优先调用默认外部模型；未授权或失败时自动回退本地智能引擎，并可一键创建缺失分类与沉淀规则。
          </HelpTip>
        </span>
      }
      action={
        <Badge tone={externalReady ? "accent" : "neutral"}>
          {externalReady ? "外部模型就绪" : "本地智能模式"}
        </Badge>
      }
    >
      <CleanRow title="AI 自动分析归类">
        <Switch
          aria-label="AI 自动分析归类"
          disabled={member}
          checked={Boolean(prefs.ai_auto_classify)}
          onCheckedChange={(ai_auto_classify) => update({ ai_auto_classify })}
        />
      </CleanRow>
      <CleanRow title="允许 AI 自动创建分类">
        <Switch
          aria-label="允许 AI 自动创建分类"
          disabled={member}
          checked={Boolean(prefs.ai_auto_create_category)}
          onCheckedChange={(ai_auto_create_category) => update({ ai_auto_create_category })}
        />
      </CleanRow>
      <CleanRow title="自动沉淀商户规则">
        <Switch
          aria-label="自动沉淀商户规则"
          disabled={member}
          checked={Boolean(prefs.ai_auto_create_rules)}
          onCheckedChange={(ai_auto_create_rules) => update({ ai_auto_create_rules })}
        />
      </CleanRow>
      <div className="mt-3 flex justify-end border-t border-[var(--edge)] pt-3">
        {member ? (
          <span className="text-[12px] text-[var(--muted)]">仅账本所有者可修改 AI 自动化与规则</span>
        ) : (
          <Link to="/tools/rules" className={buttonVariants({ variant: "soft", size: "sm", className: "no-underline" })}>
            <Sparkles size={14} />
            前往 AI 分析归类
            <ArrowRight size={14} />
          </Link>
        )}
      </div>
    </BentoCard>
  )
}
