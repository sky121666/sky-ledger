import { useEffect, useRef, useState } from "react"
import { Camera, CircleAlert } from "lucide-react"
import { Button, ResponsiveModal } from "@/components/ui"
import { decodeQrFromVideo, formatCameraError } from "./qrScan"

export function QrScannerModal({
  onDetected,
  onClose,
}: {
  onDetected: (value: string) => void
  onClose: () => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const detectedRef = useRef(onDetected)
  detectedRef.current = onDetected
  const [status, setStatus] = useState<"starting" | "scanning" | "error">("starting")
  const [error, setError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    let stream: MediaStream | null = null

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("当前环境不支持摄像头扫码，请直接粘贴配对链接")
        setStatus("error")
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        })
        if (controller.signal.aborted) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        if (controller.signal.aborted) return
        setStatus("scanning")
        const raw = await decodeQrFromVideo(video, controller.signal)
        if (!controller.signal.aborted) detectedRef.current(raw)
      } catch (err) {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return
        setError(formatCameraError(err))
        setStatus("error")
      }
    }

    void start()
    return () => {
      controller.abort()
      const video = videoRef.current
      if (video) {
        video.pause()
        video.srcObject = null
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop()
      }
    }
  }, [])

  return (
    <ResponsiveModal
      title="扫描配对二维码"
      onClose={onClose}
      footer={
        <div className="flex justify-end">
          <Button variant="soft" onClick={onClose}>取消</Button>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
          将摄像头对准已登录设备上显示的配对二维码。
        </p>

        <div className="relative aspect-square w-full max-w-[300px] overflow-hidden rounded-2xl border border-[var(--edge)] bg-black">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            aria-label="二维码扫描取景框"
            className="h-full w-full object-cover"
          />
          {status === "scanning" && (
            <div aria-hidden className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]" />
          )}
          {status === "starting" && (
            <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-xs text-white/90">
              <Camera size={22} strokeWidth={1.75} aria-hidden />
              <span>正在打开摄像头…</span>
            </div>
          )}
        </div>

        {status === "error" && error && (
          <div role="alert" className="flex w-full items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-left text-[12.5px] font-medium text-[var(--danger)]">
            <CircleAlert size={14} strokeWidth={1.75} className="shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}
      </div>
    </ResponsiveModal>
  )
}
