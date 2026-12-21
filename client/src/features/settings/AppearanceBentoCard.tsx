import { useApp } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Input, SegmentedControl, Switch } from "@/components/ui"
import { BrandIconPicker } from "./BrandIconPicker"
import { InventoryStyleCard } from "./InventoryStyleCard"

const THEME_GROUPS = [
  ["theme", "背景色调", { stone: "暖灰", zinc: "冷灰" }],
  ["color_mode", "明暗模式", { light: "浅色", dark: "深色", system: "系统" }],
  ["accent", "主题主色", { emerald: "翡翠", indigo: "靛蓝", mono: "单色" }],
] as const

const BRAND_GROUPS = [
  ["brand_mode", "品牌展示", { both: "图文", icon: "仅图", text: "仅字" }],
  ["nav_mode", "导航布局", { top: "顶部", rail: "侧栏" }],
] as const

export function AppearanceBentoCard() {
  const { prefs, update } = useApp()
  return (
    <>
      <BentoCard title="视觉主题">
        <div className="flex flex-col">
          {THEME_GROUPS.map(([key, label, items]) => (
            <CleanRow key={key} title={label}>
              <SegmentedControl<string> value={prefs[key]} items={items} onChange={(v) => update({ [key]: v })} />
            </CleanRow>
          ))}
          <CleanRow title="隐藏金额" sub="隐藏首页、明细与小组件中的敏感数字">
            <Switch
              aria-label="隐藏金额"
              checked={prefs.hide_amounts}
              onCheckedChange={(hide_amounts) => update({ hide_amounts })}
            />
          </CleanRow>
        </div>
      </BentoCard>

      <BentoCard title="品牌与导航">
        <div className="flex flex-col">
          <CleanRow title="品牌图标" sub="支持内置线性图标或上传自定义方形图标">
            <BrandIconPicker value={prefs.brand_icon} onChange={(brand_icon) => update({ brand_icon })} />
          </CleanRow>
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
          {BRAND_GROUPS.map(([key, label, items]) => (
            <CleanRow key={key} title={label}>
              <SegmentedControl<string> value={prefs[key]} items={items} onChange={(v) => update({ [key]: v })} />
            </CleanRow>
          ))}
        </div>
      </BentoCard>

      <InventoryStyleCard />
    </>
  )
}
