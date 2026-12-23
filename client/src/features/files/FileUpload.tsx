import { useRef, useState, type ChangeEvent } from "react"
import { Camera, FilePlus2, Upload } from "lucide-react"
import { Button } from "@/components/ui"
import { accepted, formatSize, invalidFile, type FileList } from "./api"

type Props = {
  data: FileList
  busy: boolean
  upload: (file: File) => void
}

export function FileUpload({ data, busy, upload }: Props) {
  const camera = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const issue = invalidFile(data, file)
  const blocked = busy || !!invalidFile(data)
  function pick(e: ChangeEvent<HTMLInputElement>) {
    setFile(e.target.files?.[0])
    e.target.value = ""
  }

  return (
    <div className="mt-4 grid gap-3 text-[13px]">
      <div className="grid gap-1 leading-relaxed text-[var(--muted)]">
        <span>支持 JPG、PNG、WebP 和静态 PDF。每件最多 {formatSize(data.max_file_bytes)}，每笔最多 {data.max_per_transaction} 件。</span>
        <span>账本已用 {formatSize(data.used_bytes)} / {formatSize(data.max_total_bytes)} · {data.used_count} / {data.max_total_count} 件</span>
      </div>
      <input hidden ref={camera} aria-label="拍摄票据" type="file" capture="environment" accept="image/*" disabled={blocked} onChange={pick} />
      <input hidden ref={picker} aria-label="选取图片或 PDF" type="file" accept={accepted} disabled={blocked} onChange={pick} />
      <div className="flex flex-wrap gap-2">
        <Button variant="accent" disabled={blocked} onClick={() => camera.current?.click()}><Camera size={16} />拍照</Button>
        <Button disabled={blocked} onClick={() => picker.current?.click()}><FilePlus2 size={16} />选择图片或 PDF</Button>
      </div>
      {file && (
        <div className="grid gap-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3">
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 break-all">{file.name}</span>
            <span className="shrink-0 tabular-nums">{formatSize(file.size)}</span>
          </div>
          <div className="text-[12px] text-[var(--muted)]">原件可能含拍摄位置等信息，会随账本备份。上传后统一命名。</div>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} variant="primary" disabled={!!issue} onClick={() => upload(file)}><Upload size={15} />上传原件</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setFile(undefined)}>取消选择</Button>
          </div>
        </div>
      )}
      {issue && <div role="alert" className="text-[var(--danger)]">{issue}</div>}
    </div>
  )
}
