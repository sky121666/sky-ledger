import { Bell, Mail, MessageSquare, Send, ShieldCheck } from "lucide-react"
import { BayerDitherBackdrop, EntityIcon } from "@/components/bento"
import { LedgerMark } from "./LedgerMark"

const CHANNELS = [
  { label: "企业微信", Icon: MessageSquare },
  { label: "钉钉", Icon: Send },
  { label: "邮箱", Icon: Mail },
  { label: "公众号", Icon: Bell },
]

export function AuthShowcase({ title }: { title: string }) {
  return (
    <aside className="hidden flex-col gap-5 lg:col-span-7 lg:flex" aria-hidden="true">
      <div className="flex items-center gap-3.5">
        <LedgerMark icon="bento" />
        <div className="min-w-0">
          <div className="truncate text-[28px] leading-tight font-bold tracking-[-0.04em] text-[var(--ink)]">
            {title}
          </div>
          <p className="m-0 mt-0.5 text-[13.5px] text-[var(--muted)]">
            私有化个人财务 · 多端同步
          </p>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3.5">
        <div className="relative col-span-12 overflow-hidden rounded-[22px] border border-[var(--edge)] bg-[var(--card)] p-5 shadow-[var(--shadow-card)] sky-squircle">
          <BayerDitherBackdrop variant="cover" className="absolute inset-0 h-full w-full" />
          <div className="relative z-[1]">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                <span>净值与现金流</span>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--accent-ink)]">
                <ShieldCheck size={12} strokeWidth={1.75} />
                本地私有部署
              </span>
            </div>

            <div className="mb-2 flex items-baseline gap-2 tabular-nums">
              <span className="text-[24px] font-bold tracking-[-0.03em] text-[var(--ink)]">¥128,460.00</span>
              <span className="text-[12px] font-medium text-[var(--accent-ink)]">+4.2%</span>
            </div>

            <svg viewBox="0 0 520 96" className="h-[92px] w-full overflow-visible" fill="none">
              <defs>
                <linearGradient id="authCurveFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-expense)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="var(--chart-expense)" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="authIncomeFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 78 C58 72 82 46 136 50 C192 54 222 20 278 26 C334 32 372 58 424 38 C462 22 492 16 520 12 L520 96 L0 96 Z"
                fill="url(#authIncomeFill)"
              />
              <path
                d="M0 78 C58 72 82 46 136 50 C192 54 222 20 278 26 C334 32 372 58 424 38 C462 22 492 16 520 12"
                stroke="var(--accent)"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <path
                d="M0 86 C64 82 92 66 148 70 C202 74 238 42 292 48 C348 54 384 72 438 56 C474 46 498 40 520 36 L520 96 L0 96 Z"
                fill="url(#authCurveFill)"
              />
              <path
                d="M0 86 C64 82 92 66 148 70 C202 74 238 42 292 48 C348 54 384 72 438 56 C474 46 498 40 520 36"
                stroke="var(--chart-expense)"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="278" cy="26" r="4" fill="var(--card)" stroke="var(--accent)" strokeWidth="2" />
              <circle cx="438" cy="56" r="4" fill="var(--card)" stroke="var(--chart-expense)" strokeWidth="2" />
            </svg>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {["多账户净值", "月度预算节奏", "端到端加密备份"].map((label) => (
                <span
                  key={label}
                  className="rounded-full border border-[var(--edge)] bg-[var(--slot)]/80 px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-secondary)]"
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="col-span-6 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] sky-squircle">
          <div className="mb-3 text-[12.5px] font-semibold text-[var(--ink-secondary)]">分类与家庭库存</div>
          <div className="flex items-center justify-between gap-2">
            <EntityIcon name="utensils" size="md" />
            <EntityIcon name="home" size="md" />
            <EntityIcon name="car" size="md" />
            <EntityIcon name="pill" size="md" />
          </div>
        </div>

        <div className="col-span-6 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] sky-squircle">
          <div className="mb-3 text-[12.5px] font-semibold text-[var(--ink-secondary)]">多通道主动提醒</div>
          <div className="grid grid-cols-2 gap-2">
            {CHANNELS.map(({ label, Icon }) => (
              <div
                key={label}
                className="flex items-center gap-1.5 rounded-xl bg-[var(--slot)]/75 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)]"
              >
                <Icon size={13} strokeWidth={1.75} className="text-[var(--accent-ink)]" />
                <span className="truncate">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}
