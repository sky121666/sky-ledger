import { useRef, useState } from "react"
import { notify } from "@/core"
import { DemoLedger, useLedgerReplacement } from "@/features/identity"
import { BentoCard, CleanRow } from "@/components/bento"
import { Button } from "@/components/ui"
import { download } from "@/platform/bridge"

export function DataBackupCard() {
  const picker = useRef<HTMLInputElement>(null)
  const replaceLedger = useLedgerReplacement()
  const [error, setError] = useState("")
  const [reloadNotice, setReloadNotice] = useState("")
  const [demo, setDemo] = useState(false)
  const [busy, setBusy] = useState<"export" | "restore" | "reset">()

  async function exportBackup() {
    if (busy) return
    setBusy("export")
    setError("")
    try {
      await download("backup/export", "sky-ledger.json")
      notify("已开始下载备份")
    } catch (e) {
      setError("导出备份失败，" + (e instanceof TypeError ? "请检查网络连接" : e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(undefined)
    }
  }

  async function replace(file?: File) {
    if (busy) return
    setBusy(file ? "restore" : "reset")
    setError("")
    try {
      const result = await replaceLedger(file ? { action: "restore", file } : { action: "clear" })
      if (!result) return
      if (result.warning) setReloadNotice(result.warning)
      else location.reload()
    } catch (e) {
      if (e instanceof TypeError) setReloadNotice("未收到服务器确认，请联网后刷新核对账本，勿重复提交。")
      else setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(undefined)
    }
  }

  if (reloadNotice) {
    return (
      <BentoCard title="备份与恢复">
        <p role="alert" className="text-sm">{reloadNotice}</p>
        <Button onClick={() => location.reload()}>刷新账本</Button>
      </BentoCard>
    )
  }

  return (
    <>
      {error && <div role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[13px] text-[var(--danger)]">{error}</div>}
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
                if (file) void replace(file)
              }}
            />
            <Button size="sm" variant="soft" loading={busy === "restore"} disabled={!!busy} onClick={() => picker.current?.click()}>
              选择文件恢复
            </Button>
          </CleanRow>
        </div>
      </BentoCard>

      {demo && <DemoLedger onClose={() => setDemo(false)} />}
      <BentoCard title="演示与重置">
        <div className="flex flex-col">
          <CleanRow title="示例账本" sub="独立只读，不影响当前账本">
            <Button size="sm" variant="secondary" aria-haspopup="dialog" disabled={!!busy} onClick={() => setDemo(true)}>
              浏览示例
            </Button>
          </CleanRow>
          <CleanRow title="清空账务" sub="不可撤销，保留账号、偏好与分类">
            <Button size="sm" variant="danger" loading={busy === "reset"} disabled={!!busy} onClick={() => void replace()}>
              清空账务
            </Button>
          </CleanRow>
        </div>
      </BentoCard>
    </>
  )
}
