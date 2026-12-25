import { useMemo, useRef, useState, type ChangeEvent } from "react"
import { ChevronsUpDown, RotateCcw, Upload } from "lucide-react"
import { BRAND_PRESET_ICONS, BrandIconGlyph, ICON_CATALOG } from "@/components/bento"
import { Button, Input, Popover, PopoverContent, PopoverTrigger, ResponsiveModal } from "@/components/ui"
import { notify } from "@/core"
import { useIsMobile } from "@/lib/useScrollFold"
import { cn } from "@/lib/utils"

const MAX_DATA_URL_LEN = 32768

async function rasterizeBrandImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(Error("图片无法读取"))
      el.src = objectUrl
    })
    const canvas = document.createElement("canvas")
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext("2d")
    if (!ctx) throw Error("浏览器不支持图片裁剪")
    const side = Math.min(img.naturalWidth || 64, img.naturalHeight || 64)
    const sx = Math.max(0, ((img.naturalWidth || side) - side) / 2)
    const sy = Math.max(0, ((img.naturalHeight || side) - side) / 2)
    ctx.drawImage(img, sx, sy, side, side, 0, 0, 64, 64)
    let dataUrl = canvas.toDataURL("image/webp", 0.88)
    if (!dataUrl.startsWith("data:image/webp;base64,") || dataUrl.length > MAX_DATA_URL_LEN) {
      dataUrl = canvas.toDataURL("image/png")
    }
    if (!/^data:image\/(png|webp|jpeg);base64,/.test(dataUrl) || dataUrl.length > MAX_DATA_URL_LEN) {
      throw Error("压缩后图片仍超出 24 KB 限制")
    }
    return dataUrl
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function BrandIconPicker({ value, onChange, inline = false }: { value: string; onChange: (next: string) => void; inline?: boolean }) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)

  const catalog = useMemo(() => {
    const seen = new Set<string>()
    const all: Array<{ name: string; label: string }> = []
    for (const item of [...BRAND_PRESET_ICONS, ...ICON_CATALOG]) {
      if (seen.has(item.name)) continue
      seen.add(item.name)
      all.push({ name: item.name, label: item.label })
    }
    return all
  }, [])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return catalog
    return catalog.filter((i) => i.label.includes(kw) || i.name.includes(kw))
  }, [catalog, q])

  const currentLabel = useMemo(() => {
    if (!value || value === "bento") return "默认账本"
    if (value.startsWith("data:image/")) return "自定义图片"
    return catalog.find((i) => i.name === value)?.label || value
  }, [catalog, value])

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      const dataUrl = await rasterizeBrandImage(file)
      onChange(dataUrl)
      setOpen(false)
    } catch (err) {
      notify(err instanceof Error ? err.message : "图片过大或格式不支持")
    }
  }

  const trigger = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={mobile ? () => setOpen(true) : undefined}
      aria-label="选择品牌图标"
      className="inline-flex h-9 w-44 cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--edge-strong)] bg-[var(--slot)] px-2.5 text-[13px] font-medium text-[var(--ink)] transition outline-none hover:bg-[var(--slot-hover)] active:bg-[var(--slot-hover)] motion-safe:active:scale-[0.99] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent-soft)] max-md:w-36"
    >
      <BrandIconGlyph icon={value} size={22} />
      <span className="truncate">{currentLabel}</span>
      <ChevronsUpDown size={14} className="ml-auto shrink-0 text-[var(--muted)]" />
    </button>
  )
  const body = (
    <>
      <Input
        aria-label="搜索图标"
        placeholder="搜索图标"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mb-2.5 h-9 text-[13px]"
      />
      <div className="grid max-h-[212px] grid-cols-6 gap-1.5 overflow-y-auto overscroll-contain pr-0.5">
        {filtered.map(({ name, label }) => {
          const active = (value || "bento") === name
          return (
            <button
              type="button"
              key={name}
              title={label}
              aria-label={label}
              onClick={() => {
                onChange(name)
                setOpen(false)
              }}
              className={cn(
                "flex h-10 w-full cursor-pointer items-center justify-center rounded-xl transition-colors",
                active
                  ? "bg-[var(--accent)] text-[var(--on)] shadow-sm"
                  : "bg-[var(--slot)]/70 text-[var(--ink-secondary)] hover:bg-[var(--slot-hover)] hover:text-[var(--ink)]",
              )}
            >
              <BrandIconGlyph
                icon={name}
                size={18}
                framed={false}
                className={cn("h-[18px] w-[18px]", active && "text-[var(--on)]")}
              />
            </button>
          )
        })}
      </div>
    </>
  )
  const footer = (
    <div className="flex items-center justify-between gap-2">
      <Button type="button" variant="soft" size="sm" onClick={() => fileRef.current?.click()}>
        <Upload size={14} />
        <span>上传图片</span>
      </Button>
      {(value && value !== "bento") && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange("bento")
            setOpen(false)
          }}
        >
          <RotateCcw size={13} />
          <span>恢复默认</span>
        </Button>
      )}
    </div>
  )
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={(e) => void handleUpload(e)}
      />
      {inline ? (
        <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)]/35 p-3">
          {body}
          <div className="mt-2.5 border-t border-[var(--edge)] pt-2.5">{footer}</div>
        </div>
      ) : mobile ? (
        <>
          {trigger}
          <ResponsiveModal open={open} title="选择品牌图标" iosSafeArea onClose={() => setOpen(false)} footer={footer}>
            {body}
          </ResponsiveModal>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent side="bottom" align="end" onOpenAutoFocus={(e) => e.preventDefault()} className="w-[308px] p-3">
            {body}
            <div className="mt-2.5 border-t border-[var(--edge)] pt-2.5">{footer}</div>
          </PopoverContent>
        </Popover>
      )}
    </>
  )
}
