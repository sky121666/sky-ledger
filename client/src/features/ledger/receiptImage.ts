import type { ClipboardEvent as ReactClipboardEvent } from "react"

export const ALLOWED_RECEIPT_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])
export const MAX_RECEIPT_SOURCE_BYTES = 15 << 20
export const MAX_RECEIPT_ENCODED_BYTES = 1536 << 10

export type CompressedReceipt = {
  name: string
  image_base64: string
  mime_type: string
  previewUrl: string
  bytes: number
}

function normalizeMime(type: string) {
  const mime = type.split(";")[0].trim().toLowerCase()
  return mime === "image/jpg" || mime === "image/pjpeg" ? "image/jpeg" : mime
}

async function detectMime(file: File) {
  if (/\.svg$/i.test(file.name)) throw Error("不支持 SVG 图片")
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(Error("读取图片失败，请重新选择"))
    reader.readAsArrayBuffer(file.slice(0, 512))
  })
  if (/^<(svg|\?xml)/i.test(new TextDecoder().decode(bytes).trimStart())) throw Error("不支持 SVG 图片")
  const head = String.fromCharCode(...bytes.subarray(0, 16))
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg"
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png"
  if (/^GIF8[79]a/.test(head)) return "image/gif"
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp"
  return ""
}

async function encode(file: Blob): Promise<Blob> {
  if (typeof Image === "undefined" || !Image.prototype.decode || !URL.createObjectURL || typeof document === "undefined") return file
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")
  if (!ctx || !canvas.toBlob) return file

  const image = new Image()
  const url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode().catch(() => { throw Error("图片无法解码，请换一张清晰的小票") })
    const { naturalWidth: width, naturalHeight: height } = image
    const render = (edge: number, quality: number) => {
      const scale = Math.min(1, edge / Math.max(width, height))
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error("图片压缩失败，请换一张图片")), "image/jpeg", quality)
      })
    }
    const first = await render(1440, 0.84)
    return first.size > (900 << 10) ? await render(1080, 0.72) : first
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function compressReceiptImage(file: File): Promise<CompressedReceipt> {
  const mime = file.type ? normalizeMime(file.type) : await detectMime(file)
  if (!ALLOWED_RECEIPT_MIMES.has(mime)) {
    throw Error("仅支持 JPEG、PNG、WebP 或 GIF 图片，不支持 SVG")
  }
  if (file.size > MAX_RECEIPT_SOURCE_BYTES) throw Error("原图超过 15 MB，请选择更小的图片")
  if (!file.size) throw Error("图片为空，请重新选择")
  const blob = await encode(file.type === mime ? file : file.slice(0, file.size, mime))
  if (blob.size > MAX_RECEIPT_ENCODED_BYTES) throw Error("图片超过 1.5 MB，请裁剪小票或换一张小图")
  const previewUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(Error("读取图片失败，请重新选择"))
    reader.readAsDataURL(blob)
  })
  return { name: file.name, image_base64: previewUrl.split(",")[1], mime_type: blob.type, previewUrl, bytes: blob.size }
}

function isClipboardImage(file: File) {
  return file.type ? ALLOWED_RECEIPT_MIMES.has(normalizeMime(file.type)) : !/\.svg$/i.test(file.name)
}

export function extractClipboardImage(e: ClipboardEvent | ReactClipboardEvent): File | null {
  const data = e.clipboardData
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind !== "file") continue
    const file = item.getAsFile()
    if (file && isClipboardImage(file)) return file
  }
  return Array.from(data?.files ?? []).find(isClipboardImage) ?? null
}

export function formatReceiptSize(bytes: number): string {
  return bytes >= (1 << 20) ? (bytes / (1 << 20)).toFixed(2) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB"
}
