import { useApp } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Input, SegmentedControl, Switch } from "@/components/ui"
import { WidgetLayoutList } from "@/features/workspace"

const groups = [
  ["brand_mode", "品牌展示", { both: "图文", icon: "仅图", text: "仅字" }],
  ["theme", "背景色调", { stone: "暖灰", zinc: "冷灰" }],
  ["color_mode", "明暗模式", { light: "浅色", dark: "深色", system: "系统" }],
  ["accent", "主题主色", { emerald: "翡翠", indigo: "靛蓝", mono: "单色" }],
  ["nav_mode", "导航布局", { top: "顶部", rail: "侧栏" }],
] as const

export function AppearanceBentoCard() {
  const { prefs, update } = useApp()
  return (
    <>
      <BentoCard span={7} title="外观与品牌">
        <div className="flex flex-col">
          <CleanRow title="品牌名称">
            <Input
              key={prefs.brand_title}
              maxLength={24}
              aria-label="品牌名称"
              className="h-9 w-44 max-md:w-36"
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
          </CleanRow>
          {groups.map(([key, label, items]) => (
            <CleanRow key={key} title={label}>
              <SegmentedControl<string> value={prefs[key]} items={items} onChange={(v) => update({ [key]: v })} />
            </CleanRow>
          ))}
          <CleanRow title="隐藏金额">
            <Switch
              aria-label="隐藏金额"
              checked={prefs.hide_amounts}
              onCheckedChange={(hide_amounts) => update({ hide_amounts })}
            />
          </CleanRow>
        </div>
      </BentoCard>
      <BentoCard span={5} title="首页卡片">
        <WidgetLayoutList />
      </BentoCard>
    </>
  )
}
