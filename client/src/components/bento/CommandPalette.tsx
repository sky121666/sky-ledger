import { useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Command } from "cmdk"
import * as Dialog from "@radix-ui/react-dialog"
import { Eye, EyeOff, Moon, PenLine, Plus, Search, Sun } from "lucide-react"
import { useApiList, useApp } from "@/core"
import type { Account, Category } from "@/types/api"
import { toolOrigin } from "@/tools/context"
import { CommandPaletteGroups } from "./CommandPaletteGroups"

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
  const location = useLocation()
  const { prefs, update } = useApp()
  const [query, setQuery] = useState("")
  const accounts = useApiList<Account>(open ? "accounts" : "")
  const expenseCats = useApiList<Category>(open ? "categories?type=expense" : "")
  const incomeCats = useApiList<Category>(open ? "categories?type=income" : "")

  const go = (path: string) => {
    onOpenChange(false)
    setQuery("")
    nav(path, { state: path.startsWith("/tools/") ? toolOrigin(location) : undefined })
  }

  const quick = (text?: string) => {
    onOpenChange(false)
    setQuery("")
    onQuickAdd(text)
  }

  const aiEnabled = prefs.ai_enabled !== false
  const q = query.trim()
  const hasAmountHint = /\d/.test(q) && !/^s3$/i.test(q)
  const categories = q ? [...expenseCats, ...incomeCats] : []

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sky-fade-anim fixed inset-0 z-50 bg-black/36" />
        <Dialog.Content
          aria-describedby={undefined}
          className="sky-cmd-anim fixed top-[20%] left-1/2 z-[60] w-[min(92vw,520px)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-modal)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-pop)] outline-none"
        >
          <Dialog.Title className="sr-only">命令面板</Dialog.Title>
          <Command label="命令面板" className="flex flex-col">
            <div className="flex items-center gap-2.5 border-b border-[var(--edge)] px-4">
              <Search size={16} className="text-[var(--muted)]" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                placeholder="搜索页面、账户、分类，或输入金额记账…"
                className="h-12 w-full bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
              />
              <kbd className="auth-kbd shrink-0">ESC</kbd>
            </div>
            <Command.List className="max-h-[340px] overflow-y-auto p-2">
              <Command.Empty className="py-6 text-center text-[13px] text-[var(--muted)]">
                没有匹配命令
              </Command.Empty>
              {hasAmountHint && (
                <Command.Group heading="极速记账">
                  <Command.Item
                    value={`quick ${q}`}
                    onSelect={() => quick(q)}
                    className="bg-[var(--accent-soft)]/55 ring-1 ring-[var(--accent)]/18"
                  >
                    <PenLine size={16} className="text-[var(--accent)]" />
                    <span>{aiEnabled ? `AI 识别记账：${q}` : `快速记账：${q}`}</span>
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
              <CommandPaletteGroups
                accounts={accounts}
                categories={categories}
                hideAmounts={prefs.hide_amounts}
                aiEnabled={aiEnabled}
                query={q}
                onNavigate={go}
              />
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
