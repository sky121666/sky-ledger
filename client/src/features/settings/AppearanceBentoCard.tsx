import { useApp } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Input, Field, SegmentedControl, Switch } from "@/components/ui"
import { Layout } from "@/features/workspace"
const groups = [
  ["theme", "背景", { stone: "暖灰", zinc: "冷灰" }],
  ["color_mode", "显示", { light: "浅色", dark: "深色", system: "系统" }],
  ["accent", "主色", { emerald: "翡翠", indigo: "靛蓝", mono: "单色" }],
  ["brand_mode", "品牌", { both: "图标和文字", icon: "图标", text: "文字" }],
] as const
export function AppearanceBentoCard() {
  const { prefs, update } = useApp()
  return (
    <>
      <BentoCard span={7} title="外观">
        {groups.map(([key, label, items]) => (
          <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={key}>
            {label}
            <SegmentedControl<string> value={prefs[key]} items={items} onChange={(v) => update({ [key]: v })} />
          </div>
        ))}
        <Field label="名称" className="mt-3">
          <Input
            key={prefs.brand_title}
            maxLength={24}
            defaultValue={prefs.brand_title || "sky账本"}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur()
            }}
            onBlur={(e) => {
              const title = e.currentTarget.value.trim() || "sky账本"
              e.currentTarget.value = title
              if (title !== prefs.brand_title) update({ brand_title: title })
            }}
          />
        </Field>
      </BentoCard>
      <BentoCard span={5} title="导航与首页">
        <CleanRow title="导航">
          <SegmentedControl
            items={{ top: "顶部", rail: "侧栏" }}
            value={prefs.nav_mode}
            onChange={(nav_mode) => update({ nav_mode })}
          />
        </CleanRow>
        <CleanRow title="首页卡片">
          <Layout />
        </CleanRow>
        <CleanRow title="隐藏金额">
          <Switch
            aria-label="隐藏金额"
            checked={prefs.hide_amounts}
            onCheckedChange={(hide_amounts) => update({ hide_amounts })}
          />
        </CleanRow>
      </BentoCard>
    </>
  )
}
