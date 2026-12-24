import { useEffect, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { BentoCard, BentoGrid, PageTopBar } from "@/components/bento"
import { Button, EmptyState, useConfirm } from "@/components/ui"
import { client, invalidateDomainQueries, notify } from "@/core"
import { changeFile, fileError, fileLabel, filePath, readFile, saveFile, useFileQuery, type FileInfo, type FileList } from "./api"
import { FilePreview, FileRows, type Preview } from "./FileRows"
import { FileUpload } from "./FileUpload"
import { FileTransaction, TransactionPicker } from "./TransactionPicker"

function TransactionFiles({ id, reset }: { id: number; reset: () => void }) {
  const { data, isPending, error, key, refetch } = useFileQuery<FileList>(filePath(id))
  const confirm = useConfirm()
  const [preview, setPreview] = useState<Preview>()
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function perform(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setMessage("")
    try {
      await action()
    } catch (e) {
      if (mounted.current) {
        setMessage(fileError(e))
        void refetch()
      }
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function change(target: File | FileInfo) {
    if (!data) return
    void perform(async () => {
      if ("id" in target && !await confirm({
        title: "删除这份附件？",
        description: `${fileLabel(target)} 将被永久删除，不进入交易回收站。请先下载留存。`,
        confirmLabel: "删除附件",
        destructive: true,
      })) return
      if (!mounted.current) return
      const updated = await changeFile(data, target)
      if (mounted.current) {
        client.setQueryData(key, updated)
        notify("id" in target ? "附件已删除" : "原件已上传")
      }
      await invalidateDomainQueries("transactions")
    })
  }

  function open(item: FileInfo, view: boolean) {
    void perform(async () => {
      const body = await readFile(id, item)
      if (!mounted.current) return
      if (view && item.mime_type !== "application/pdf") setPreview({ item, body })
      else await saveFile(body, item)
    })
  }

  if (isPending) return <p role="status">正在加载票据…</p>
  if (error || !data || data.transaction.id !== id) return (
    <EmptyState kind="failed" title="无法读取这笔交易的附件" description={error ? fileError(error) : "交易已变化"}
      action={<Button onClick={() => refetch()}>重试</Button>} secondaryAction={<Button onClick={reset}>重新选择交易</Button>} />
  )
  return (
    <>
      {message && <div role="alert" className="mb-3 text-sm text-[var(--danger)]">{message}</div>}
      <BentoGrid>
        <BentoCard title="关联交易" span={5} action={<Button variant="ghost" disabled={busy} onClick={reset}>更换交易</Button>}>
          <FileTransaction tx={data.transaction} />
          <FileUpload key={data.transaction.updated_at} data={data} busy={busy} upload={change} />
        </BentoCard>
        <BentoCard title={`已上传 · ${data.items.length} 件`} span={7}>
          <FileRows items={data.items} busy={busy} open={open} remove={change} />
        </BentoCard>
      </BentoGrid>
      {preview && <FilePreview {...preview} tx={data.transaction} close={() => setPreview(undefined)} />}
    </>
  )
}

export function FilesPage() {
  const [search, setSearch] = useSearchParams()
  const raw = search.get("tx")
  const id = raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0
  function select(next?: number) {
    setSearch((prev) => {
      const params = new URLSearchParams(prev)
      if (next) params.set("tx", String(next))
      else params.delete("tx")
      return params
    }, { replace: true })
  }
  return (
    <>
      <PageTopBar title="交易附件" />
      {raw !== null && !id && <p role="alert">交易编号无效，请重新选择</p>}
      {id ? <TransactionFiles key={id} id={id} reset={() => select()} /> : <TransactionPicker select={select} />}
    </>
  )
}
