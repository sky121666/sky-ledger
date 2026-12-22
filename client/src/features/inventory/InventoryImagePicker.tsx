import { useRef, useState, type ClipboardEvent, type DragEvent } from "react"
import { ImagePlus, Trash2, Upload } from "lucide-react"
import { Badge, Button } from "@/components/ui"
import { cn } from "@/lib/utils"
import { compressInventoryImage, formatByteSize, type CompressedImage } from "./imageUtils"
import { useItemImage } from "./useItemImage"

export function InventoryImagePicker({
  itemId,
  existingUrl,
  pending,
  removed,
  disabled,
  onSelect,
  onRemove,
  onError,
}: {
  itemId?: number
  existingUrl?: string
  pending: CompressedImage | null
  removed: boolean
  disabled?: boolean
  onSelect: (img: CompressedImage) => void
  onRemove: () => void
  onError: (msg: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const existing = useItemImage(itemId, !pending && !removed ? existingUrl : undefined)
  const previewSrc = pending?.previewUrl || existing
  const hasImage = !!pending || (!removed && !!existingUrl)

  async function handleFile(file?: File | null) {
    if (!file || disabled) return
    setLoading(true)
    onError("")
    try {
      onSelect(await compressInventoryImage(file))
    } catch (err) {
      onError(err instanceof Error ? err.message : "图片处理失败")
    } finally {
      setLoading(false)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    void handleFile(e.dataTransfer.files?.[0])
  }

  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"))
    if (file) {
      e.preventDefault()
      void handleFile(file)
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onPaste={handlePaste}
      className={cn(
        "col-span-2 flex items-center gap-3.5 rounded-2xl border border-dashed p-3 transition-colors",
        dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]/35" : "border-[var(--edge-strong)] bg-[var(--slot)]/55",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        aria-label="选择物品图片"
        className="sr-only"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ""
          void handleFile(f)
        }}
      />
      <button
        type="button"
        disabled={disabled || loading}
        onClick={() => inputRef.current?.click()}
        aria-label={hasImage ? "更换图片" : "上传图片"}
        className="relative grid h-16 w-16 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-[14px] border border-[var(--edge)] bg-[var(--card)] text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--ink)]"
      >
        {previewSrc ? (
          <img src={previewSrc} alt="物品预览" className="inv-thumb-img h-full w-full object-cover" />
        ) : (
          <ImagePlus size={20} />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] font-medium text-[var(--ink)]">物品图片</span>
          {pending && <Badge tone="accent">{formatByteSize(pending.bytes)}</Badge>}
          {!pending && previewSrc && <Badge tone="neutral">已保存</Badge>}
        </div>
        <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">
          支持点击、拖拽或粘贴，自动压缩至 640px
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="soft" loading={loading} disabled={disabled} onClick={() => inputRef.current?.click()}>
          <Upload size={13} />
          <span>{hasImage ? "更换" : "上传"}</span>
        </Button>
        {hasImage && (
          <Button size="icon-sm" variant="ghost" aria-label="清除图片" disabled={disabled || loading} onClick={onRemove}>
            <Trash2 size={14} className="text-[var(--danger)]" />
          </Button>
        )}
      </div>
    </div>
  )
}
