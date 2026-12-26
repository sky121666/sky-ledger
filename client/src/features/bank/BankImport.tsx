import { useState } from "react"
import { ChevronDown, Download, FileUp } from "lucide-react"
import { Button, Card, CardTitle, DatePicker, Field, Input, Select } from "@/components/ui"
import { cents, month, today } from "@/core"
import { exportError, notifyExport } from "@/lib/exportReceipt"
import { mobile } from "@/platform/bridge"
import { saveExport } from "@/platform/fileExport"
import type { Account } from "@/types/api"
import { encodeFile, inspect, preview, type Inspection, type Mapping, type Plan } from "./api"
import { MappingFields } from "./MappingFields"
import bankTemplate from "./templates/bank.csv?url&inline"
import creditTemplate from "./templates/credit.xlsx?url&inline"

const templates = [
  { label: "银行卡 CSV", url: bankTemplate, name: "银行卡收支模板.csv", mime: "text/csv" },
  { label: "信用卡 XLSX", url: creditTemplate, name: "信用卡模板.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
]

function Templates() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function save({ url, name, mime }: typeof templates[number]) {
    setBusy(true)
    setError("")
    try {
      const response = await fetch(url)
      if (!response.ok) throw Error("无法读取模板")
      notifyExport(await saveExport(response, name, mime), "模板")
    } catch (error) {
      setError("导出模板失败，" + exportError(error))
    } finally {
      setBusy(false)
    }
  }
  const style = "flex items-center gap-1 text-[var(--accent-ink)] disabled:opacity-50"
  return <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
    <span className="text-[var(--muted)]">下载模板，使用前替换示例行</span>
    {templates.map((item) => mobile
      ? <button type="button" className={style + " min-h-11"} key={item.name} disabled={busy} onClick={() => save(item)}><Download size={14} />{item.label}</button>
      : <a className={style} key={item.name} href={item.url} download={item.name}><Download size={14} />{item.label}</a>)}
    {error && <span role="alert" className="text-[var(--danger)]">{error}</span>}
  </div>
}

type Props = { accounts: Account[], initial: number, onPlan: (plan: Plan) => void }

export function BankImport({ accounts, initial, onPlan }: Props) {
  const [id, setId] = useState(initial)
  const account = accounts.find((a) => a.id === id)
  const debt = account?.type === "credit" || account?.type === "loan"
  const [start, setStart] = useState(month() + "-01")
  const [end, setEnd] = useState(today())
  const [closing, setClosing] = useState("")
  const [positive, setPositive] = useState(debt)
  const [content, setContent] = useState("")
  const [name, setName] = useState("")
  const [header, setHeader] = useState("")
  const [sheet, setSheet] = useState<Inspection>()
  const [columns, setColumns] = useState<Mapping>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const [manual, setManual] = useState(false)
  const matched = !!(sheet?.columns.date && (sheet.columns.amount || sheet.columns.expense || sheet.columns.income))
  const canCollapse = matched && Number(header) === sheet?.header_row
  const expanded = manual || !canCollapse

  async function load(file?: File) {
    setError("")
    setBusy(true)
    setSheet(undefined)
    if (file) {
      setName(file.name)
      setHeader("")
      setContent("")
    }
    try {
      const data = file ? await encodeFile(file) : content
      setContent(data)
      const info = await inspect(data, file ? 0 : Number(header))
      setManual(false)
      setSheet(info)
      setHeader(String(info.header_row))
      setColumns(info.columns)
      if (info.start_on && info.end_on) {
        setStart(info.start_on)
        setEnd(info.end_on)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function check() {
    if (!sheet || !account) return
    setBusy(true)
    setError("")
    try {
      if (!columns.date || !(columns.amount || columns.expense || columns.income)) throw Error("请选择日期和金额对应的列")
      const closingCents = closing.trim() ? cents(closing) : (account.balance_cents ?? 0)
      onPlan(await preview({ account_id: account.id, content, header_row: sheet.header_row, columns,
        start_on: start, end_on: end, positive_expense: positive, closing_cents: closingCents }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <Card className="gap-4">
    <CardTitle>导入账单流水</CardTitle>
    <div className="grid gap-2">
      <h3 className="text-sm font-semibold">1 · 选择账户</h3>
      <Field label="对账账户">
        <Select ariaLabel="对账账户" value={account ? String(account.id) : ""} disabled={busy}
          options={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
          onValueChange={(v) => {
            const type = accounts.find((a) => a.id === Number(v))?.type
            setId(Number(v))
            setClosing("")
            setPositive(type === "credit" || type === "loan")
          }} />
      </Field>
    </div>
    <div className="grid min-w-0 gap-2">
      <h3 className="text-sm font-semibold">2 · 选择账单</h3>
      <div className="rounded-[var(--radius-slot)] bg-[var(--slot)] p-4">
        <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-[var(--radius-slot)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
          <FileUp size={21} className="shrink-0 text-[var(--accent-ink)]" />
          <span className="grid min-w-0 gap-1">
            <strong className="truncate">{name || "选择 CSV 或 XLSX 文件"}</strong>
            <span className="text-xs leading-relaxed text-[var(--muted)]">UTF-8、GBK 或 Excel 第一张表 · 4 MiB 以内 · 最多 3000 行。文件仅发到账本服务器解析，确认前不入账。</span>
          </span>
          <input className="sr-only" type="file" aria-label="选择银行账单" accept=".csv,.xlsx" disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ""
              if (file) void load(file)
            }} />
        </label>
        <Templates />
      </div>
      {!!content && <div>
        {canCollapse && <button type="button" aria-expanded={expanded} onClick={() => setManual(!manual)}
          className="flex items-center gap-2 py-2 text-left text-sm text-[var(--accent-ink)]">
          格式或列识别有误？手动调整（已自动匹配日期与金额列）
          <ChevronDown size={16} aria-hidden className={expanded ? "shrink-0 rotate-180" : "shrink-0"} />
        </button>}
        <div className="collapse-grid" data-open={expanded} inert={!expanded}>
          <div className="collapse-grid-inner">
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <span>{sheet?.format} 表头行号</span>
              <Input aria-label="表头行号" className="w-24" min={1} type="number" disabled={busy} value={header}
                onChange={(e) => { setManual(true); setHeader(e.target.value) }} />
              <Button size="sm" disabled={busy} onClick={() => void load()}>重新识别</Button>
            </div>
            {sheet && <MappingFields {...{ sheet, columns, positive, setPositive }} onChange={setColumns} />}
          </div>
        </div>
      </div>}
    </div>
    <div className="grid gap-3">
      <h3 className="text-sm font-semibold">3 · 核对范围与期末{debt ? "欠款" : "余额"}</h3>
      <Field label={debt ? "期末欠款（元，选填）" : "银行期末余额（元，选填）"}>
        <Input disabled={busy} inputMode="decimal" value={closing} placeholder="不填则直接导入并核对流水" onChange={(e) => setClosing(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="起始日期"><DatePicker ariaLabel="起始日期" value={start} onChange={setStart} /></Field>
        <Field label="截止日期"><DatePicker ariaLabel="截止日期" value={end} onChange={setEnd} /></Field>
      </div>
    </div>
    {error && <span role="alert" className="text-[var(--danger)]">{error}</span>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs leading-relaxed text-[var(--muted)]">仅核对所选账户和日期范围内的流水。</span>
      <Button loading={busy} variant="primary" disabled={!sheet || !account || Number(header) !== sheet.header_row} onClick={() => void check()}>开始核对</Button>
    </div>
  </Card>
}
