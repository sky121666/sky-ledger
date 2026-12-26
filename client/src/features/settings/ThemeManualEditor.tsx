import { BentoCard } from "@/components/bento"
import { Input } from "@/components/ui"
import type { ColorTheme } from "@/types/api"

export type ColorSlotKey = "surface_tint" | "accent" | "income" | "expense" | "warn" | "chart"

const COLOR_SLOTS: ReadonlyArray<{ key: ColorSlotKey; label: string; hint: string }> = [
  { key: "surface_tint", label: "表面基调", hint: "页面与卡片底色微调" },
  { key: "accent", label: "主强调色", hint: "主按钮、选中态与高亮" },
  { key: "income", label: "收入金额", hint: "收入与正向涨跌" },
  { key: "expense", label: "支出警示", hint: "支出金额与危险操作" },
  { key: "warn", label: "预算提醒", hint: "临近上限与提醒徽章" },
  { key: "chart", label: "图表线条", hint: "趋势曲线与数据主线" },
]

export function ThemeManualEditor({
  draft,
  hexInputs,
  onNameChange,
  onPickColor,
  onHexChange,
  onHexBlur,
}: {
  draft: ColorTheme
  hexInputs: Record<ColorSlotKey, string>
  onNameChange: (name: string) => void
  onPickColor: (key: ColorSlotKey, hex: string) => void
  onHexChange: (key: ColorSlotKey, raw: string) => void
  onHexBlur: (key: ColorSlotKey) => void
}) {
  return (
    <BentoCard title="手动精细配色">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-[var(--ink-secondary)]">主题名称</span>
          <Input
            aria-label="自定义主题名称"
            maxLength={24}
            value={draft.name}
            onChange={(e) => onNameChange(e.target.value)}
            className="max-w-[180px]"
          />
        </div>
        <div className="grid grid-cols-1 gap-2">
          {COLOR_SLOTS.map(({ key, label, hint }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/55 px-2.5 py-2"
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--ink)]">{label}</div>
                <div className="truncate text-[11px] text-[var(--muted)]">{hint}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <label
                  className="relative size-7 shrink-0 cursor-pointer overflow-hidden rounded-full ring-1 ring-black/15"
                  style={{ backgroundColor: draft[key] }}
                >
                  <input
                    type="color"
                    aria-label={`选择${label}`}
                    value={draft[key]}
                    onChange={(e) => onPickColor(key, e.target.value)}
                    className="absolute -inset-2 h-11 w-11 cursor-pointer opacity-0"
                  />
                </label>
                <label className="inline-flex h-7 items-center gap-0.5 rounded-[6px] border border-[var(--edge)] bg-[var(--card)] px-1.5 font-mono text-[11.5px] text-[var(--ink)]">
                  <span aria-hidden className="text-[var(--muted)]">#</span>
                  <input
                    type="text"
                    aria-label={`${label} HEX`}
                    maxLength={6}
                    value={hexInputs[key]}
                    onChange={(e) => onHexChange(key, e.target.value)}
                    onBlur={() => onHexBlur(key)}
                    className="w-[48px] border-0 bg-transparent p-0 text-[11.5px] text-[var(--ink)] lowercase outline-none"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </div>
    </BentoCard>
  )
}
