import { useState } from "react"
import { ArrowRight, CheckCircle2, Settings2 } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import { readBrandTitle } from "./api"
import { AuthTray, LedgerMark } from "./AuthChrome"
import { SetupStarterStep } from "./SetupStarterStep"

export function SetupWizard({
  step,
  dbDriver,
  encryptionEnabled,
  onStepChange,
  onFinish,
}: {
  step: "starter" | "done"
  dbDriver?: "sqlite" | "postgres"
  encryptionEnabled?: boolean
  onStepChange: (next: "starter" | "done") => void
  onFinish: (hashPath?: string) => void
}) {
  const [brandTitle] = useState(() => readBrandTitle())
  const [summary, setSummary] = useState<string[]>([])
  const activeIndex = step === "starter" ? 2 : 3

  return (
    <AuthTray split={false} brandTitle={brandTitle}>
      <div className="flex flex-col items-center text-center">
        <LedgerMark />
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          <Badge tone="neutral">{dbDriver === "postgres" ? "PostgreSQL" : "SQLite"}</Badge>
          <Badge tone={encryptionEnabled ? "accent" : "warn"}>
            {encryptionEnabled ? "密钥已加密" : "未开启静态加密"}
          </Badge>
        </div>
        <h1 className="m-0 mt-3 text-[20px] font-bold tracking-[-0.03em] text-[var(--ink)]">
          {step === "starter" ? "初始化账本" : "安装完成"}
        </h1>
        <p className="m-0 mt-1 text-[12.5px] text-[var(--muted)]">
          {step === "starter" ? "创建首个账户、导入备份或体验演示数据" : "现在可以开始日常记账"}
        </p>
        <ol aria-label="安装步骤" className="mt-4 flex w-full items-center gap-2 text-[11.5px] font-medium">
          {[
            { n: 1, label: "管理员" },
            { n: 2, label: "账本" },
            { n: 3, label: "完成" },
          ].map((item) => (
            <li
              key={item.n}
              className={`flex flex-1 items-center justify-center gap-1 rounded-full border py-1 ${
                item.n < activeIndex
                  ? "border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                  : item.n === activeIndex
                    ? "border-[var(--ink)]/20 bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-key)]"
                    : "border-[var(--edge)] text-[var(--muted)]"
              }`}
            >
              <span>{item.n}.</span>
              <span>{item.label}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-5">
        {step === "starter" ? (
          <SetupStarterStep
            onComplete={(lines) => {
              setSummary(lines)
              onStepChange("done")
            }}
            onSkip={() => {
              setSummary(["已跳过初始数据配置，可随时在账本中添加账户"])
              onStepChange("done")
            }}
          />
        ) : (
          <div className="grid gap-4">
            <div className="grid gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/45 p-3.5 text-[12.5px] text-[var(--ink-secondary)]">
              <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                <CheckCircle2 size={16} className="text-[var(--accent-ink)]" />
                <span>准备就绪</span>
              </div>
              {summary.map((line) => (
                <div key={line} className="pl-6">{line}</div>
              ))}
            </div>
            <div className="grid gap-2">
              <Button variant="primary" size="lg" className="w-full" onClick={() => onFinish("#/")}>
                <span>进入工作台</span>
                <ArrowRight size={15} />
              </Button>
              <Button variant="soft" size="md" className="w-full" onClick={() => onFinish("#/settings")}>
                <Settings2 size={15} />
                <span>前往设置（AI / 通知 / Webhook）</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </AuthTray>
  )
}
