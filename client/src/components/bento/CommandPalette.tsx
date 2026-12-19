import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { Command } from "cmdk"
import * as Dialog from "@radix-ui/react-dialog"
import {
  CreditCard,
  Eye,
  EyeOff,
  Home,
  LineChart,
  ListOrdered,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Target,
  Wallet,
} from "lucide-react"
import { useApp } from "@/core"

function PaletteHalo({ active }: { active: boolean }) {
  const sweepRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!active) return
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (reduced) return
    const el = sweepRef.current
    if (!el) return
    const start = performance.now()
    let rafId = 0

    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 720))
      const ease = 1 - Math.pow(1 - t, 3)
      el.style.opacity = String(Math.sin(t * Math.PI) * 0.9)
      el.style.transform = `translateX(${-45 + ease * 90}%) scaleX(${0.45 + Math.sin(t * Math.PI) * 0.55})`
      if (t < 1) rafId = requestAnimationFrame(step)
      else el.style.opacity = "0"
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [active])

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 overflow-hidden rounded-t-[inherit]"
    >
      <div
        className="h-24 transition-opacity duration-300 ease-[var(--ease-out-strong)]"
        style={{
          opacity: active ? 1 : 0,
          background:
            "radial-gradient(72% 100% at 50% -12%, color-mix(in srgb, var(--accent) 16%, transparent) 0%, color-mix(in srgb, var(--accent) 5%, transparent) 48%, transparent 78%)",
        }}
      />
      <div
        ref={sweepRef}
        className="absolute inset-x-0 top-0 h-[1.5px] opacity-0"
        style={{
          background:
            "linear-gradient(90deg, transparent, color-mix(in srgb, color-mix(in srgb, var(--accent) 82%, white 18%) 78%, transparent), transparent)",
          willChange: "transform, opacity",
        }}
      />
    </div>
  )
}

export function CommandPalette({
  open,
  onOpenChange,
  onQuickAdd,
  dark,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onQuickAdd: (text?: string) => void
  dark: boolean
}) {
  const nav = useNavigate()
  const { prefs, update } = useApp()
  const [query, setQuery] = useState("")

  const go = (path: string) => {
    onOpenChange(false)
    setQuery("")
    nav(path)
  }

  const quick = (text?: string) => {
    onOpenChange(false)
    setQuery("")
    onQuickAdd(text)
  }

  const hasAmountHint = /\d/.test(query)

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-50 bg-black/28 backdrop-blur-[5px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="sky-dialog-anim fixed top-[22%] left-1/2 z-[60] w-[min(92vw,520px)] -translate-x-1/2 overflow-hidden rounded-[22px] border border-[var(--edge)] bg-[var(--card)]/96 shadow-[var(--shadow-pop)] backdrop-blur-2xl outline-none"
        >
          <PaletteHalo active={hasAmountHint} />
          <Dialog.Title className="sr-only">命令面板</Dialog.Title>
          <Command label="命令面板" className="relative z-20 flex flex-col">
            <div className="flex items-center gap-2.5 border-b border-[var(--edge)] px-4">
              <Search size={16} className="text-[var(--muted)]" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder="输入金额一句话记账，或搜索页面…"
                className="h-12 w-full bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
              />
            </div>
            <Command.List className="max-h-[320px] overflow-y-auto p-2">
              <Command.Empty className="py-6 text-center text-[13px] text-[var(--muted)]">
                没有匹配命令
              </Command.Empty>
              {hasAmountHint && (
                <Command.Group heading="极速记账">
                  <Command.Item
                    value={`quick ${query}`}
                    onSelect={() => quick(query.trim())}
                    className="bg-[var(--accent-soft)]/55 ring-1 ring-[var(--accent)]/18"
                  >
                    <Sparkles size={16} className="text-[var(--accent)]" />
                    <span>AI 识别记账：{query.trim()}</span>
                  </Command.Item>
                </Command.Group>
              )}
              <Command.Group heading="常用操作">
                <Command.Item onSelect={() => quick()}>
                  <Plus size={16} className="text-[var(--accent)]" />
                  <span>记一笔</span>
                </Command.Item>
                <Command.Item
                  onSelect={() => {
                    update({ hide_amounts: !prefs.hide_amounts })
                    onOpenChange(false)
                  }}
                >
                  {prefs.hide_amounts ? <Eye size={16} /> : <EyeOff size={16} />}
                  <span>{prefs.hide_amounts ? "显示金额" : "隐藏金额"}</span>
                </Command.Item>
                <Command.Item
                  onSelect={() => {
                    update({ color_mode: dark ? "light" : "dark" })
                    onOpenChange(false)
                  }}
                >
                  {dark ? <Sun size={16} /> : <Moon size={16} />}
                  <span>切换{dark ? "浅色" : "深色"}外观</span>
                </Command.Item>
              </Command.Group>
              <Command.Group heading="跳转页面">
                {[
                  ["/", "首页", Home],
                  ["/ledger", "明细", ListOrdered],
                  ["/accounts", "账户", Wallet],
                  ["/analytics", "统计", LineChart],
                  ["/budgets", "预算", Target],
                  ["/liabilities", "负债借贷", CreditCard],
                  ["/inventory", "物品药箱", Package],
                  ["/settings", "设置外观", Settings],
                ].map(([path, label, Icon]) => {
                  const Cmp = Icon as typeof Home
                  return (
                    <Command.Item key={path as string} onSelect={() => go(path as string)}>
                      <Cmp size={16} className="text-[var(--muted)]" />
                      <span>{label as string}</span>
                    </Command.Item>
                  )
                })}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
