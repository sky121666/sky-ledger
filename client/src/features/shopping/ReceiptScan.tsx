import { useRef, useState } from "react"
import { Camera, ImagePlus, ScanLine, X } from "lucide-react"
import { Link } from "react-router-dom"
import { Button, useConfirm } from "@/components/ui"
import { useApiQuery } from "@/core"
import { compressReceiptImage, type CompressedReceipt } from "@/lib/receiptImage"
import type { AIProvider } from "@/types/api"
import { scanReceipt, type Scan } from "./api"

interface Props {
  busy: boolean
  setBusy: (flag: boolean) => void
  apply: (draft: Scan) => void
}

export function ReceiptScan({ busy, setBusy, apply }: Props) {
  const confirm = useConfirm()
  const camera = useRef<HTMLInputElement>(null)
  const ref = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<CompressedReceipt>()
  const [error, setError] = useState("")
  const providers = useApiQuery<{ items: AIProvider[] }>("ai/providers")
  const provider = providers.data?.items.find((p) => p.is_default)

  async function select(image?: File) {
    if (!image || busy) return
    setBusy(true)
    setFile(undefined)
    setError("")
    try {
      setFile(await compressReceiptImage(image))
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法打开图片")
    } finally {
      setBusy(false)
    }
  }

  async function recognize() {
    if (!provider?.allow_data_upload || !file || busy) return
    const accepted = await confirm({
      title: "发送这张图片进行识别？",
      description: `图片中的所有信息都会发送给 ${provider.name}（${new URL(provider.base_url).host} · ${provider.model}）。请遮挡会员号、电话等隐私。识别成功后会替换当前商品和金额，核对保存后才会记账。`,
      confirmLabel: "确认发送",
    })
    if (!accepted) return
    setBusy(true)
    setError("")
    try {
      apply(await scanReceipt(provider, file))
    } catch (e) {
      setError((e instanceof Error ? e.message : "识别失败") + "。已保留原内容，可继续手填。")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3">
      <input ref={camera} className="hidden" type="file" aria-label="拍摄小票" accept="image/*" capture="environment"
        onChange={(e) => { void select(e.target.files?.[0]); e.target.value = "" }} />
      <input ref={ref} className="hidden" type="file" aria-label="小票图片" accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(e) => { void select(e.target.files?.[0]); e.target.value = "" }} />
      {file && <img alt="本地小票预览" src={file.previewUrl} className="size-14 rounded-[var(--radius-chip)] bg-[var(--card)] object-contain" />}
      <div className="min-w-[140px] flex-1 text-[12.5px] leading-relaxed text-[var(--muted)]">
        <p className="font-medium text-[var(--ink)]">{file ? "核对图片后再发送" : "识别小票商品"}</p>
        {providers.isLoading ? "正在读取默认服务商…" : provider?.allow_data_upload
          ? "仅在确认后发送图片，账本不会保存原图。"
          : <Link className="underline" to="/settings?tab=ai">在设置中启用视觉模型和上传授权</Link>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!file && <Button variant="primary" onClick={() => camera.current?.click()} disabled={busy}><Camera size={16} />拍照</Button>}
        <Button variant="soft" onClick={() => ref.current?.click()} disabled={busy}><ImagePlus size={16} />{file ? "换图" : "选择图片"}</Button>
        {file && <>
          <Button variant="primary" loading={busy} disabled={!provider?.allow_data_upload} onClick={recognize}>
            <ScanLine size={15} />识别商品
          </Button>
          <Button variant="icon" size="icon-sm" aria-label="移除图片" disabled={busy}
            onClick={() => { setFile(undefined); setError("") }}><X size={15} /></Button>
        </>}
      </div>
      {error && <p role="alert" className="basis-full text-[13px] text-[var(--danger)]">{error}</p>}
    </div>
  )
}
