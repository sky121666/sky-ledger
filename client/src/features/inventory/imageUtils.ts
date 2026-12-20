import { server } from "@/platform/bridge"

export const MAX_UPLOAD_SOURCE_BYTES = 15 << 20
export const MAX_ENCODED_IMAGE_BYTES = 256 << 10

export interface CompressedImage {
  image_base64: string
  mime_type: string
  previewUrl: string
  bytes: number
}

export function resolveItemImageSrc(imageUrl?: string): string {
  if (!imageUrl) return ""
  if (/^(https?:|data:|blob:)/.test(imageUrl)) return imageUrl
  return server() + imageUrl
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(Error("无法读取图片文件"))
    }
    img.src = url
  })
}

function encodeCanvas(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality))
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || "")
      const idx = result.indexOf(",")
      resolve(idx >= 0 ? result.slice(idx + 1) : result)
    }
    reader.onerror = () => reject(Error("读取图片失败"))
    reader.readAsDataURL(blob)
  })
}

async function renderScaled(img: HTMLImageElement, maxDim: number, quality: number): Promise<{ blob: Blob; mime: string }> {
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
  const width = Math.max(1, Math.round(img.naturalWidth * ratio))
  const height = Math.max(1, Math.round(img.naturalHeight * ratio))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw Error("浏览器不支持图片压缩")
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, 0, width, height)

  const webp = await encodeCanvas(canvas, "image/webp", quality)
  if (webp && webp.type === "image/webp") return { blob: webp, mime: "image/webp" }
  const jpeg = await encodeCanvas(canvas, "image/jpeg", quality)
  if (jpeg) return { blob: jpeg, mime: "image/jpeg" }
  throw Error("图片压缩失败")
}

export async function compressInventoryImage(file: File): Promise<CompressedImage> {
  if (!file.type.startsWith("image/")) throw Error("请选择图片文件")
  if (file.size > MAX_UPLOAD_SOURCE_BYTES) throw Error("原图不能超过 15 MB")
  const img = await loadImageFromFile(file)
  let rendered = await renderScaled(img, 640, 0.82)
  if (rendered.blob.size > 200 << 10) {
    rendered = await renderScaled(img, 480, 0.68)
  }
  if (rendered.blob.size > MAX_ENCODED_IMAGE_BYTES) {
    throw Error("压缩后图片仍超过 256 KB，请换一张更小的图片")
  }
  const image_base64 = await blobToBase64(rendered.blob)
  return {
    image_base64,
    mime_type: rendered.mime,
    previewUrl: `data:${rendered.mime};base64,${image_base64}`,
    bytes: rendered.blob.size,
  }
}
