import { useEffect, useRef, useState } from "react"
import { RotateCcw, Sparkles } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, Button, Input } from "@/components/ui"
import { notify, useApp } from "@/core"
import { applyColorThemeVars, DEFAULT_THEME_PREVIEW, isValidHex6 } from "@/lib/colorTheme"
import { api } from "@/platform/bridge"
import type { ColorTheme } from "@/types/api"
import { ThemeManualEditor, type ColorSlotKey } from "./ThemeManualEditor"
import { ThemePreviewStrip } from "./ThemePreviewStrip"

const AI_PROMPTS = [
  "京都抹茶书房",
  "午夜私人银行黑金",
  "北境深海极光",
  "焦糖燕麦纸感手账",
]

interface AiThemeResp {
  source: "ai" | "local"
  theme: ColorTheme
  rationale: string
  message?: string
}

function initialDraft(current?: ColorTheme | null): ColorTheme {
  if (current) return { ...current }
  return { ...DEFAULT_THEME_PREVIEW, id: "custom", name: "我的自定义主题" }
}

function toHexInputs(theme: ColorTheme): Record<ColorSlotKey, string> {
  return {
    surface_tint: theme.surface_tint.slice(1),
    accent: theme.accent.slice(1),
    income: theme.income.slice(1),
    expense: theme.expense.slice(1),
    warn: theme.warn.slice(1),
    chart: theme.chart.slice(1),
  }
}

export function ThemeStudioPanel({ onClose }: { onClose: () => void }) {
  const { prefs, update } = useApp()
  const [draft, setDraft] = useState<ColorTheme>(() => initialDraft(prefs.color_theme))
  const [hexInputs, setHexInputs] = useState<Record<ColorSlotKey, string>>(() => toHexInputs(draft))
  const [prompt, setPrompt] = useState("")
  const [generating, setGenerating] = useState(false)
  const [aiMeta, setAiMeta] = useState<{ source: "ai" | "local"; rationale: string; message?: string } | null>(null)
  const savedRef = useRef(false)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  const isDark = () =>
    typeof document !== "undefined" ? document.documentElement.dataset.dark === "true" : prefs.color_mode === "dark"

  useEffect(() => {
    if (typeof document === "undefined") return
    const root = document.documentElement
    const apply = () => applyColorThemeVars(root, draft, prefsRef.current.accent, root.dataset.dark === "true")
    apply()
    if (typeof MutationObserver === "undefined") return
    const observer = new MutationObserver(apply)
    observer.observe(root, { attributes: true, attributeFilter: ["data-dark"] })
    return () => observer.disconnect()
  }, [draft, prefs.color_mode])

  useEffect(() => () => {
    if (!savedRef.current && typeof document !== "undefined") {
      const p = prefsRef.current
      applyColorThemeVars(document.documentElement, p.color_theme, p.accent, isDark())
    }
  }, [])

  function updateSlotColor(key: ColorSlotKey, rawHex: string) {
    const normalized = rawHex.toLowerCase()
    if (!isValidHex6(normalized)) return
    setHexInputs((prev) => ({ ...prev, [key]: normalized.slice(1) }))
    setDraft((prev) => ({ ...prev, id: prev.id === "ai" ? "ai" : "custom", [key]: normalized }))
  }

  function updateSlotHexText(key: ColorSlotKey, raw: string) {
    const cleaned = raw.replace(/[^0-9a-fA-F]/g, "").slice(0, 6).toLowerCase()
    setHexInputs((prev) => ({ ...prev, [key]: cleaned }))
    if (cleaned.length === 6) {
      setDraft((prev) => ({ ...prev, id: prev.id === "ai" ? "ai" : "custom", [key]: `#${cleaned}` }))
    }
  }

  async function handleGenerate(inputText?: string) {
    const text = (inputText ?? prompt).trim()
    if (!text || generating) return
    if (inputText) setPrompt(inputText)
    setGenerating(true)
    try {
      const res = (await api("ai/theme", "POST", { prompt: text, color_mode: prefs.color_mode })) as AiThemeResp
      setDraft(res.theme)
      setHexInputs(toHexInputs(res.theme))
      setAiMeta({ source: res.source, rationale: res.rationale, message: res.message })
    } catch (err) {
      notify(err instanceof Error ? err.message : "生成主题失败，请稍后重试")
    } finally {
      setGenerating(false)
    }
  }

  function handleSave() {
    const cleanName = draft.name.trim() || "自定义主题"
    const next: ColorTheme = { ...draft, id: draft.id || "custom", name: cleanName.slice(0, 24) }
    savedRef.current = true
    update({ color_theme: next, accent: next.accent as `#${string}` })
    notify(`已应用主题「${next.name}」`)
    onClose()
  }

  function handleReset() {
    savedRef.current = true
    update({ color_theme: null, accent: "emerald" })
    notify("已恢复默认翡翠主题")
    onClose()
  }

  return (
    <div className="flex flex-col gap-4">
      <ThemePreviewStrip hideAmounts={prefs.hide_amounts} />

      {prefs.ai_enabled !== false && (
        <BentoCard title="AI 生成主题" action={<Badge tone="accent">实时预览</Badge>}>
          <div className="flex flex-col gap-2.5">
            <div className="flex gap-2">
              <Input
                aria-label="AI 主题风格描述"
                maxLength={200}
                value={prompt}
                placeholder="描述想要的氛围，如：京都雨夜抹茶、午夜黑金..."
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    void handleGenerate()
                  }
                }}
              />
              <Button variant="primary" disabled={!prompt.trim()} loading={generating} onClick={() => void handleGenerate()}>
                <Sparkles size={14} strokeWidth={1.75} aria-hidden />
                <span>生成</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {AI_PROMPTS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerate(chip)}
                  className="cursor-pointer rounded-full border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors [@media(hover:hover)]:hover:bg-[var(--slot-hover)]"
                >
                  {chip}
                </button>
              ))}
            </div>
            {aiMeta && (
              <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/70 px-3 py-2 text-[12px] leading-relaxed text-[var(--ink-secondary)]">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                  <span>{draft.name}</span>
                  <Badge tone={aiMeta.source === "ai" ? "accent" : "neutral"}>
                    {aiMeta.source === "ai" ? "AI 定制" : "本地灵感"}
                  </Badge>
                </div>
                <p className="m-0 mt-1 text-[var(--muted)]">{aiMeta.rationale}</p>
                {aiMeta.message && <p className="m-0 mt-1 text-[11.5px] text-[var(--warn)]">{aiMeta.message}</p>}
              </div>
            )}
          </div>
        </BentoCard>
      )}

      <ThemeManualEditor
        draft={draft}
        hexInputs={hexInputs}
        onNameChange={(name) => setDraft((prev) => ({ ...prev, name }))}
        onPickColor={updateSlotColor}
        onHexChange={updateSlotHexText}
        onHexBlur={(key) => {
          if (hexInputs[key].length !== 6) {
            setHexInputs((prev) => ({ ...prev, [key]: draft[key].slice(1) }))
          }
        }}
      />

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button variant="soft" onClick={handleReset}>
          <RotateCcw size={14} strokeWidth={1.75} aria-hidden />
          <span>恢复默认</span>
        </Button>
        <Button variant="primary" onClick={handleSave}>
          保存并应用主题
        </Button>
      </div>
    </div>
  )
}
