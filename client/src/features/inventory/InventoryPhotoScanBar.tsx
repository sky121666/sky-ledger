import { useRef, useState, type ChangeEvent } from "react"
import { Camera, Sparkles } from "lucide-react"
import { Button } from "@/components/ui"
import { recognizeInventoryPhoto, type InventoryVisionDraft } from "./api"
import { compressInventoryImage, type CompressedImage } from "./imageUtils"

interface Props {
  disabled?: boolean
  preview: CompressedImage | null
  onImageReady: (img: CompressedImage) => void
  onRecognized: (draft: InventoryVisionDraft) => void
  onError: (msg: string) => void
}

export function InventoryPhotoScanBar({ disabled, preview, onImageReady, onRecognized, onError }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [scanning, setScanning] = useState(false)
  const [done, setDone] = useState(false)

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    onError("")
    setDone(false)
    setScanning(true)
    try {
      const img = await compressInventoryImage(file)
      onImageReady(img)
      const draft = await recognizeInventoryPhoto({
        image_base64: img.image_base64,
        mime_type: img.mime_type,
      })
      onRecognized(draft)
      setDone(true)
    } catch (err) {
      onError(err instanceof Error ? err.message : "图片识别失败，已保留商品图供手动填写")
    } finally {
      setScanning(false)
    }
  }

  return (
    <div className="col-span-2 flex items-center justify-between gap-2.5 rounded-xl border border-dashed border-[var(--edge)] bg-[var(--slot)]/45 px-3 py-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onPick}
      />
      <div className="flex min-w-0 items-center gap-2.5">
        {preview ? (
          <img
            src={preview.previewUrl}
            alt="商品预览"
            className="h-9 w-9 shrink-0 rounded-lg border border-[var(--edge)] object-cover"
          />
        ) : (
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--card)] text-[var(--muted)]">
            <Camera size={16} />
          </span>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-[13px] font-medium text-[var(--ink)]">
            <Sparkles size={13} className="shrink-0 text-[var(--accent)]" />
            <span className="truncate">
              {scanning ? "正在识别包装信息…" : done ? "已自动填入并附为商品图" : "拍包装识别"}
            </span>
          </div>
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        variant="soft"
        loading={scanning}
        disabled={disabled || scanning}
        onClick={() => inputRef.current?.click()}
      >
        {preview ? "重拍" : "拍照 / 选图"}
      </Button>
    </div>
  )
}
