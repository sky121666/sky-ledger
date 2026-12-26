interface BarcodeDetection {
  rawValue?: string
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<BarcodeDetection[]>
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike

function barcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof globalThis === "undefined") return null
  const ctor = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector
  return typeof ctor === "function" ? (ctor as BarcodeDetectorCtor) : null
}

export function hasCameraScanner(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia)
}

export function formatCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "未获得相机权限，请在系统设置中允许相机访问，或直接粘贴配对链接"
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "未检测到可用摄像头，请直接粘贴配对链接"
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "摄像头正被其他应用占用，请关闭后重试"
  }
  return err instanceof Error && err.message ? err.message : "无法打开摄像头，请直接粘贴配对链接"
}

export async function decodeQrFromVideo(
  video: HTMLVideoElement,
  signal?: AbortSignal,
  timeoutMs = 60_000,
): Promise<string> {
  const NativeCtor = barcodeDetectorCtor()
  const detector = NativeCtor ? new NativeCtor({ formats: ["qr_code"] }) : null
  const jsQR = detector ? null : (await import("jsqr")).default
  const canvas = jsQR ? document.createElement("canvas") : null
  const ctx = canvas?.getContext("2d", { willReadFrequently: true }) ?? null

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal?.aborted) throw Object.assign(Error("已取消扫码"), { name: "AbortError" })
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      if (detector) {
        const hits = await detector.detect(video).catch(() => [])
        const raw = hits.find((item) => typeof item.rawValue === "string" && item.rawValue.trim())?.rawValue?.trim()
        if (raw) return raw
      } else if (jsQR && canvas && ctx) {
        const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
        const w = Math.max(1, Math.round(video.videoWidth * scale))
        const h = Math.max(1, Math.round(video.videoHeight * scale))
        if (canvas.width !== w) canvas.width = w
        if (canvas.height !== h) canvas.height = h
        ctx.drawImage(video, 0, 0, w, h)
        const frame = ctx.getImageData(0, 0, w, h)
        const hit = jsQR(frame.data, w, h, { inversionAttempts: "dontInvert" })
        const raw = hit?.data?.trim()
        if (raw) return raw
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 180))
  }
  throw Error("未识别到二维码，请调整距离重试或粘贴配对链接")
}
