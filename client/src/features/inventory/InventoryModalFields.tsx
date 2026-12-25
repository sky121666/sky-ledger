import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { DatePicker, Field, Input } from "@/components/ui"
import type { InventoryBatch, InventoryItem } from "@/types/api"
import { InventoryImagePicker } from "./InventoryImagePicker"
import type { CompressedImage } from "./imageUtils"
import type { EditorState } from "./api"

export function InventoryOptionalFields({
  mode,
  batchMode,
  item,
  batch,
  moreOpen,
  summary,
  busy,
  pendingImage,
  removeImage,
  opened,
  showExpiry,
  expiry,
  categoryField,
  restockToggle,
  note,
  onToggleOpen,
  onSelectImage,
  onRemoveImage,
  onError,
  onOpenedChange,
  onNoteChange,
}: {
  mode: EditorState["mode"]
  batchMode: boolean
  item?: InventoryItem
  batch?: InventoryBatch
  moreOpen: boolean
  summary: string
  busy: boolean
  pendingImage: CompressedImage | null
  removeImage: boolean
  opened: string
  showExpiry: boolean
  expiry: ReactNode
  categoryField: ReactNode
  restockToggle: ReactNode
  note: string
  onToggleOpen: () => void
  onSelectImage: (img: CompressedImage) => void
  onRemoveImage: () => void
  onError: (msg: string) => void
  onOpenedChange: (v: string) => void
  onNoteChange: (v: string) => void
}) {
  return (
    <>
      <button type="button" aria-expanded={moreOpen} onClick={onToggleOpen}
        className="col-span-2 flex min-h-10 cursor-pointer items-center justify-between rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-[12.5px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">
        <span className="shrink-0">{moreOpen ? "收起选填项" : "更多选填"}</span>
        <span className="ml-2 flex min-w-0 items-center gap-1">
          <span className="truncate">{summary}</span>
          <ChevronDown size={15} className={`shrink-0 transition-transform motion-reduce:transition-none ${moreOpen ? "rotate-180" : ""}`} />
        </span>
      </button>
      <div className="col-span-2 collapse-grid motion-reduce:transition-none" data-open={moreOpen} inert={!moreOpen}>
        <div className="collapse-grid-inner">
          <div className="grid grid-cols-2 gap-3 pt-1">
            {!batchMode && (
              <InventoryImagePicker
                itemId={item?.id} existingUrl={item?.image_url} pending={pendingImage} removed={removeImage} disabled={busy}
                onSelect={onSelectImage}
                onRemove={onRemoveImage}
                onError={onError}
              />
            )}
            {mode === "新增物品" && categoryField}
            {!item && (
              <>
                <Field label="位置">
                  <Input name="location" defaultValue={batch?.location} placeholder="如：客厅药箱" />
                </Field>
                <Field label="开封日期"><DatePicker allowClear value={opened} onChange={onOpenedChange} /></Field>
                {!showExpiry && expiry}
              </>
            )}
            {!batchMode && (
              <Field label="条码" className={item ? "col-span-2" : undefined}>
                <Input name="barcode" defaultValue={item?.barcode} placeholder="可选" />
              </Field>
            )}
            {mode === "新增物品" && restockToggle}
            <Field label={batchMode ? "批次备注" : "备注"} className="col-span-2">
              <Input name={batchMode ? "batchNote" : "note"} value={note} onChange={(e) => onNoteChange(e.target.value)} placeholder="可选" />
            </Field>
          </div>
        </div>
      </div>
    </>
  )
}
