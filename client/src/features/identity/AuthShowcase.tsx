import { Bell, Mail, MessageSquare, Send, ShieldCheck } from "lucide-react"
import { EntityIcon } from "@/components/bento"
import { LedgerMark } from "./LedgerMark"

const CHANNELS = [
  { label: "企业微信", Icon: MessageSquare, tint: "#0284c7" },
  { label: "钉钉", Icon: Send, tint: "#2563eb" },
  { label: "邮箱", Icon: Mail, tint: "#d97706" },
  { label: "公众号", Icon: Bell, tint: "#059669" },
]

export function AuthShowcase({ title }: { title: string }) {
  return (
    <aside className="hidden flex-col gap-6 lg:col-span-7 lg:flex" aria-hidden="true">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3.5">
          <LedgerMark icon="bento" />
          <div className="min-w-0">
            <div className="truncate text-[28px] leading-tight font-bold tracking-[-0.04em] text-[var(--ink)]">
              {title}
            </div>
            <p className="m-0 mt-1 text-[14px] text-[var(--muted)]">
              私有化个人财务、家庭药箱与多通道提醒
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-3.5">
        <div className="col-span-12 overflow-hidden rounded-[22px] border border-[var(--edge)] bg-[var(--card)] p-5 shadow-[var(--shadow-card)] sky-squircle">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--ink-secondary)]">
              <span className="h-2 w-2 rounded-full bg-[var(--chart-expense)]" />
              <span>净值与现金流趋势</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--income-soft)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--income)]">
              <ShieldCheck size={12} />
              本地私有部署
            </span>
          </div>

          <svg viewBox="0 0 520 112" className="h-[104px] w-full overflow-visible" fill="none">
            <defs>
              <linearGradient id="authCurveFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--chart-expense)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--chart-expense)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="authIncomeFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--income)" stopOpacity="0.16" />
                <stop offset="100%" stopColor="var(--income)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 92 C58 84 82 54 136 58 C192 62 222 24 278 30 C334 36 372 68 424 44 C462 26 492 18 520 14 L520 112 L0 112 Z"
              fill="url(#authIncomeFill)"
            />
            <path
              d="M0 92 C58 84 82 54 136 58 C192 62 222 24 278 30 C334 36 372 68 424 44 C462 26 492 18 520 14"
              stroke="var(--income)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M0 100 C64 96 92 78 148 82 C202 86 238 48 292 56 C348 64 384 84 438 66 C474 54 498 48 520 42 L520 112 L0 112 Z"
              fill="url(#authCurveFill)"
            />
            <path
              d="M0 100 C64 96 92 78 148 82 C202 86 238 48 292 56 C348 64 384 84 438 66 C474 54 498 48 520 42"
              stroke="var(--chart-expense)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="278" cy="30" r="4.5" fill="var(--card)" stroke="var(--income)" strokeWidth="2.2" />
            <circle cx="438" cy="66" r="4.5" fill="var(--card)" stroke="var(--chart-expense)" strokeWidth="2.2" />
          </svg>

          <div className="mt-3 flex flex-wrap gap-2">
            {["多账户净值", "月度预算节奏", "AI 一句话记账"].map((label) => (
              <span
                key={label}
                className="rounded-full border border-[var(--edge)] bg-[var(--slot)]/80 px-3 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)]"
              >
                {label}
              </span>
            ))}
          </div>
        </div>

        <div className="col-span-6 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] sky-squircle">
          <div className="mb-3 text-[12.5px] font-semibold text-[var(--ink-secondary)]">直观分类与药箱</div>
          <div className="flex items-center justify-between gap-2">
            <EntityIcon name="utensils" size="md" />
            <EntityIcon name="home" size="md" />
            <EntityIcon name="car" size="md" />
            <EntityIcon name="pill" size="md" />
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--warn)]" />
            <span>支持实拍包装图与临期预警</span>
          </div>
        </div>

        <div className="col-span-6 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] sky-squircle">
          <div className="mb-3 text-[12.5px] font-semibold text-[var(--ink-secondary)]">多通道主动提醒</div>
          <div className="grid grid-cols-2 gap-2">
            {CHANNELS.map(({ label, Icon, tint }) => (
              <div
                key={label}
                className="flex items-center gap-1.5 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/65 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-secondary)]"
              >
                <Icon size={13} style={{ color: tint }} />
                <span className="truncate">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}
