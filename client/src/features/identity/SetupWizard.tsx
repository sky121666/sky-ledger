import { useState } from "react"
import { ArrowRight, CheckCircle2, FileSpreadsheet, Plus, Wallet } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import { databaseLabel, readBrandTitle, readNeedsAccount, writeNeedsAccount } from "./api"
import { AuthTray } from "./AuthChrome"
import { LedgerMark } from "./LedgerMark"
import { SetupStarterStep } from "./SetupStarterStep"

export function SetupWizard({
  step,
  dbDriver,
  encryptionEnabled,
  jwtSecretPersistent,
  secureTransport,
  onStepChange,
  onFinish,
}: {
  step: "starter" | "done"
  dbDriver?: "sqlite" | "postgres"
  encryptionEnabled?: boolean
  jwtSecretPersistent?: boolean
  secureTransport?: boolean
  onStepChange: (next: "starter" | "done") => void
  onFinish: (hashPath?: string) => void
}) {
  const [brandTitle] = useState(() => readBrandTitle())
  const [summary, setSummary] = useState<string[]>([])
  const [needsAccount, setNeedsAccount] = useState(() => step === "done" && readNeedsAccount())
  const activeIndex = step === "starter" ? 2 : 3
  const isHttps =
    typeof secureTransport === "boolean"
      ? secureTransport
      : typeof location !== "undefined" && (location.protocol === "https:" || location.protocol === "mygo:")

  function complete(lines: string[], needsFirstAccount = false) {
    setNeedsAccount(needsFirstAccount)
    writeNeedsAccount(needsFirstAccount)
    setSummary(lines)
    onStepChange("done")
  }

  return (
    <AuthTray split={false} brandTitle={brandTitle}>
      <div className="flex flex-col items-center text-center">
        <LedgerMark />
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          <Badge tone="neutral">{databaseLabel(dbDriver) ?? "数据库未知"}</Badge>
          {typeof encryptionEnabled === "boolean"
            ? <Badge tone={encryptionEnabled ? "accent" : "warn"}>{encryptionEnabled ? "密钥已加密" : "未开启静态加密"}</Badge>
            : <Badge tone="neutral">加密状态未知</Badge>}
        </div>
        <h1 className="m-0 mt-3 text-[20px] font-bold tracking-[-0.03em] text-[var(--ink)]">
          {step === "starter" ? "初始化账本" : "安装完成"}
        </h1>
        <p className="m-0 mt-1 text-[12.5px] text-[var(--muted)]">
          {step === "starter" ? "创建首个账户、恢复备份或浏览独立示例账本" : needsAccount ? "记账或导入账单前，先添加资金账户" : "现在可以开始日常记账"}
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
            onReview={() => onFinish("#/accounts")}
            onComplete={complete}
            onSkip={() => complete(["已跳过初始数据配置，可随时在账本中添加账户"], true)}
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
            <details className="rounded-xl border border-[var(--edge)] bg-[var(--slot)]/35 px-3.5 py-2.5 text-[12px] text-[var(--ink-secondary)]">
              <summary className="cursor-pointer select-none font-medium text-[var(--ink)]">
                部署自检
              </summary>
              <dl className="m-0 mt-2 grid gap-1.5 border-t border-[var(--edge)] pt-2">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">数据库</dt>
                  <dd className="m-0 font-medium">{databaseLabel(dbDriver) ?? "未知"}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">静态加密</dt>
                  <dd className="m-0 font-medium">
                    {typeof encryptionEnabled === "boolean" ? (encryptionEnabled ? "已开启" : "未开启（建议配置 LEDGER_ENCRYPTION_KEY）") : "未知"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">JWT 密钥持久化</dt>
                  <dd className="m-0 font-medium">
                    {typeof jwtSecretPersistent === "boolean" ? (jwtSecretPersistent ? "已持久化" : "未持久化（重启后需重新登录）") : "未知"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">HTTPS 传输</dt>
                  <dd className="m-0 font-medium">{isHttps ? "安全传输" : "非 HTTPS（生产建议启用）"}</dd>
                </div>
              </dl>
            </details>
            <div className="grid gap-2">
              {needsAccount ? (
                <Button variant="primary" size="lg" onClick={() => onStepChange("starter")}>
                  <Wallet size={15} />创建首个账户
                </Button>
              ) : (
                <>
                  <Button variant="primary" size="lg" onClick={() => onFinish("#/ledger?action=quick")}>
                    <Plus size={16} />记一笔
                  </Button>
                  <Button variant="soft" onClick={() => onFinish("#/ledger?action=import")}>
                    <FileSpreadsheet size={15} />导入我的账单
                  </Button>
                </>
              )}
              <Button variant="ghost" onClick={() => onFinish("#/")}>
                <span>进入工作台</span>
                <ArrowRight size={15} />
              </Button>
            </div>
          </div>
        )}
      </div>
    </AuthTray>
  )
}
