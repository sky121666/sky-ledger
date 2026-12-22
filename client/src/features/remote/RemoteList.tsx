import { useState } from "react"
import { ShieldCheck } from "lucide-react"
import { BentoCard, Pager } from "@/components/bento"
import { Button } from "@/components/ui"
import { dateText, type Preview, type RemoteFile } from "./api"

const rows = { transactions: "交易", accounts: "账户", inventory_items: "物品", import_batches: "导入批次", inventory_images: "物品图片", transaction_files: "交易附件" }
const pageSize = 8

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B"
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KiB"
  return (bytes / 1024 ** 2).toFixed(1) + " MiB"
}

export function RemoteList({ items, busy, preview, book, onList, onPreview, onRestore }: {
  items?: RemoteFile[]
  busy: string
  preview?: Preview
  book: string
  onList: () => void
  onPreview: (file: RemoteFile) => void
  onRestore: (preview: Preview) => void
}) {
  const [page, setPage] = useState(1)
  return (
    <BentoCard title="远端文件" action={
      <Button variant="soft" disabled={!!busy} loading={busy === "list"} onClick={() => { setPage(1); onList() }}>
        {items ? "刷新列表" : "查看列表"}
      </Button>
    }>
      {!items?.length && <p className="text-sm text-[var(--muted)]">{items ? "远端目录中暂无本账本的备份。" : "查看当前账本的加密备份，选择文件后可校验并预览。"}</p>}
      <ul className="divide-y divide-[var(--edge)]">
        {items?.slice((page - 1) * pageSize, page * pageSize).map((file) => (
          <li key={file.name} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-medium tabular-nums">{dateText(file.exported_at)}</div>
                <p className="mt-1 text-xs text-[var(--muted)]">{fileSize(file.size_bytes)} · {file.sha256.slice(0, 12)}</p>
              </div>
              <Button variant="soft" disabled={!!busy} loading={busy === file.name} onClick={() => onPreview(file)}>校验并预览</Button>
            </div>
            {preview?.file.name === file.name && (
              <div className="mt-3 grid gap-3 rounded-xl bg-[var(--slot)] p-4 text-[13px]">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="shrink-0 text-[var(--accent-ink)]" size={18} />
                  <span className="break-all">{book} · 完整性校验通过</span>
                </div>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {Object.entries(rows).map(([key, title]) => (
                    <div key={key}>
                      <dt className="text-[var(--muted)]">{title}</dt>
                      <dd className="text-base font-semibold tabular-nums">{preview.counts[key] ?? 0}</dd>
                    </div>
                  ))}
                </dl>
                <p className="break-all text-xs text-[var(--muted)]">SHA-256 · {preview.file.sha256}</p>
                <p>预览有效至 {dateText(preview.expires_at)}。恢复会替换当前账本的全部业务数据。</p>
                <Button variant="danger" loading={busy === "restore"} disabled={!!busy} onClick={() => onRestore(preview)}>恢复此备份</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <Pager page={page} total={items?.length} size={pageSize} onChange={setPage} />
    </BentoCard>
  )
}
