import { useRef, useState } from "react"
import { run } from "@/core"
import { BentoCard, CleanRow } from "@/components/bento"
import { Button, useConfirm } from "@/components/ui"
import { api, download } from "@/platform/bridge"

export function DataBackupCard() {
  const picker = useRef<HTMLInputElement>(null)
  const ask = useConfirm()
  const [busy, setBusy] = useState<"export" | "restore" | "demo" | "reset">()

  function exportBackup() {
    setBusy("export")
    void run(() => download("backup/export", "sky-ledger.json")).finally(() => setBusy(undefined))
  }

  async function restore(file: File) {
    setBusy("restore")
    await run(async () => {
      const data = JSON.parse(await file.text())
      if (data?.format !== "sky-ledger-v2" || data.schema_version !== 1) throw Error("无效的备份格式或版本")
      const ok = await ask({
        title: "恢复备份？",
        description: "将原子替换全部账务数据与物品图片，此操作不可撤销。",
        confirmLabel: "替换并恢复",
        destructive: true,
      })
      if (!ok) return "已取消"
      await api("backup/restore", "POST", file)
      location.reload()
    })
    setBusy(undefined)
  }

  async function fillDemo() {
    const ok = await ask({
      title: "填充 1 年演示数据？",
      description: "将重置当前账务表并生成过去 12 个月的演示流水、预算、分期与药箱。",
      confirmLabel: "立即填充",
    })
    if (!ok) return
    setBusy("demo")
    await run(async () => {
      const res = await api("backup/seed-demo", "POST", {})
      return `已生成 ${res.months} 个月 · ${res.transactions} 笔演示交易`
    })
    setBusy(undefined)
  }

  async function resetLedger() {
    const ok = await ask({
      title: "清空账务数据？",
      description: "仅保留账号、外观偏好、AI 服务商与默认分类。",
      confirmLabel: "确认清空",
      destructive: true,
    })
    if (!ok) return
    setBusy("reset")
    await run(() => api("backup/clear-data", "POST", {}))
    setBusy(undefined)
  }

  return (
    <>
      <BentoCard title="备份与恢复">
        <div className="flex flex-col">
          <CleanRow title="全量备份" sub="导出 JSON 文件，包含账务、设置与物品图片">
            <Button size="sm" variant="primary" loading={busy === "export"} disabled={!!busy} onClick={exportBackup}>
              导出备份
            </Button>
          </CleanRow>
          <CleanRow title="从备份恢复" sub="兼容旧版备份文件，恢复时原子替换当前账本">
            <input
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-label="选择备份"
              ref={picker}
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ""
                if (file) void restore(file)
              }}
            />
            <Button size="sm" variant="soft" loading={busy === "restore"} disabled={!!busy} onClick={() => picker.current?.click()}>
              选择文件恢复
            </Button>
          </CleanRow>
        </div>
      </BentoCard>

      <BentoCard title="演示与重置">
        <div className="flex flex-col">
          <CleanRow title="演示数据" sub="覆盖当前账务并生成近 12 个月完整示例数据">
            <Button size="sm" variant="secondary" loading={busy === "demo"} disabled={!!busy} onClick={() => void fillDemo()}>
              填充 1 年数据
            </Button>
          </CleanRow>
          <CleanRow title="清空账务" sub="不可撤销，保留账号、偏好与分类">
            <Button size="sm" variant="danger" loading={busy === "reset"} disabled={!!busy} onClick={() => void resetLedger()}>
              清空账务
            </Button>
          </CleanRow>
        </div>
      </BentoCard>
    </>
  )
}
