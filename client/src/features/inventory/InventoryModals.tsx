import { useState, type FormEvent } from "react"
import { ChevronDown } from "lucide-react"
import { Button, DatePicker, Field, Input, ResponsiveModal, Switch, useConfirm } from "@/components/ui"
import { decimal, run, save, useApp } from "@/core"
import { api } from "@/platform/bridge"
import type { InventoryItem } from "@/types/api"
import { batches, deleteItemImage, items, uploadItemImage, type EditorState } from "./api"
import { InventoryImagePicker } from "./InventoryImagePicker"
import type { CompressedImage } from "./imageUtils"

export function InventoryModals({ editor, close }: { editor: EditorState; close: () => void }) {
  const { mode } = editor
  const { quick } = useApp()
  const seed = editor.mode === "新增物品" ? editor.seed : undefined
  const expense = seed?.expense_cents ?? 0
  const [recordExpense, setRecordExpense] = useState(true)
  const item = editor.mode === "编辑物品" ? editor.item : undefined
  const batch = "batch" in editor ? editor.batch : undefined
  const batchMode = mode === "补货" || Boolean(batch)
  const [moreOpen, setMoreOpen] = useState(Boolean(
    item?.image_url || item?.barcode || item?.note || batch?.location || batch?.opened_on || batch?.note,
  ))
  const [category, setCategory] = useState(item?.category ?? seed?.category ?? "")
  const [note, setNote] = useState(item?.note ?? seed?.note ?? batch?.note ?? "")
  const [medicine, setMedicine] = useState(item?.is_medicine ?? seed?.is_medicine ?? false)
  const [restock, setRestock] = useState(item?.needs_restock ?? false)
  const [opened, setOpened] = useState(batch?.opened_on ?? "")
  const [expires, setExpires] = useState(batch?.expires_on ?? seed?.expires_on ?? "")
  const [pendingImage, setPendingImage] = useState<CompressedImage | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const ask = useConfirm()
  const target = batch
    ? batches + "/" + batch.id
    : item
      ? items + "/" + item.id
      : editor.mode === "补货"
        ? items + "/" + editor.item.id + "/restock"
        : items

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const value = (key: string) => String(data.get(key) ?? "").trim()
    const quantity = Number(value("quantity"))
    if (!Number.isFinite(quantity) || quantity < 0) return setError("库存不可为负数")
    if (mode === "补货" && !quantity) return setError("补货数量不可为零")
    setError("")
    const lot = {
      quantity,
      opened_on: opened,
      expires_on: expires,
      location: value("location"),
      note: value("batchNote"),
    }
    const body = batchMode ? lot : {
      name: value("name"),
      unit: value("unit"),
      category: value("category"),
      barcode: value("barcode"),
      note: value("note"),
      is_medicine: medicine,
      needs_restock: restock,
      initial_batch: !item && quantity ? lot : undefined,
    }
    setBusy(true)
    if (batchMode) {
      if (!(await save(target, body, batch ? "PATCH" : "POST", close))) setBusy(false)
      return
    }
    const ok = await run(
      async () => {
        const saved = (await api(target, item ? "PUT" : "POST", body)) as InventoryItem
        if (pendingImage) {
          await uploadItemImage(saved.id, { image_base64: pendingImage.image_base64, mime_type: pendingImage.mime_type })
        } else if (item && removeImage && item.image_url) {
          await deleteItemImage(saved.id)
        }
        if (recordExpense && expense > 0) quick(`${saved.name} ${decimal(expense)}`)
      },
      close,
      "inventory",
    )
    if (!ok) setBusy(false)
  }

  async function remove() {
    if (await ask({ title: batch ? "删除批次？" : "删除物品及全部批次？", destructive: true, confirmLabel: "删除" }))
      await save(target, undefined, "DELETE", close)
  }

  const toggleCls =
    "flex h-11 cursor-pointer items-center justify-between rounded-xl border border-[var(--edge)] bg-[var(--slot)]/65 px-3 text-[13.5px] font-medium text-[var(--ink)] select-none"

  const showExpiry = batchMode || (!item && (medicine || Boolean(expires)))
  const expiry = <Field label="到期日期"><DatePicker allowClear value={expires} onChange={setExpires} /></Field>
  const categoryField = (
    <Field label="分类">
      <Input name="category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="如：常备药" />
    </Field>
  )
  const restockToggle = (
    <label className={toggleCls}>
      <span>加入待买</span>
      <Switch checked={restock} onCheckedChange={setRestock} />
    </label>
  )
  const summary = [
    mode === "新增物品" && (category.trim() || "分类"),
    !batchMode && (pendingImage || (item?.image_url && !removeImage) ? "已附图片" : "图片"),
    !item && "位置", note.trim() ? "含备注" : "备注",
  ].filter(Boolean).join(" · ")

  return (
    <ResponsiveModal title={mode} onClose={close}>
      <form className="grid grid-cols-2 gap-3" onSubmit={submit}>
        {!batchMode && (
          <Field label="物品名称" className="col-span-2">
            <Input name="name" required defaultValue={item?.name ?? seed?.name} placeholder="如：布洛芬缓释胶囊" />
          </Field>
        )}
        {!item && (
          <Field label="数量">
            <Input required type="number" step="any" min={0} name="quantity" defaultValue={batch?.quantity ?? seed?.quantity ?? 1} />
          </Field>
        )}
        {!batchMode && (
          <>
            <Field label="单位">
              <Input name="unit" required defaultValue={item?.unit ?? seed?.unit ?? (seed?.is_medicine ? "盒" : "件")} placeholder="盒 / 瓶 / 件" />
            </Field>
            {item && categoryField}
            <label className={toggleCls + (item ? "" : showExpiry ? " self-end" : " col-span-2")}>
              <span>放入药箱</span>
              <Switch checked={medicine} onCheckedChange={setMedicine} />
            </label>
            {item && restockToggle}
          </>
        )}
        {showExpiry && expiry}
        {expense > 0 && (
          <label className={toggleCls + " col-span-2"}>
            <span>保存后同步记支出 ¥{decimal(expense)}</span>
            <Switch aria-label={`保存后同步记支出 ¥${decimal(expense)}`} disabled={busy}
              checked={recordExpense} onCheckedChange={setRecordExpense} />
          </label>
        )}
        <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}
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
                  onSelect={(img) => { setPendingImage(img); setRemoveImage(false) }}
                  onRemove={() => { setPendingImage(null); setRemoveImage(true) }}
                  onError={setError}
                />
              )}
              {mode === "新增物品" && categoryField}
              {!item && (
                <>
                  <Field label="位置">
                    <Input name="location" defaultValue={batch?.location} placeholder="如：客厅药箱" />
                  </Field>
                  <Field label="开封日期"><DatePicker allowClear value={opened} onChange={setOpened} /></Field>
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
                <Input name={batchMode ? "batchNote" : "note"} value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
              </Field>
            </div>
          </div>
        </div>
        {error && (
          <p role="alert" className="col-span-2 m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
            {error}
          </p>
        )}
        <div className="col-span-2 mt-1 flex items-center justify-between gap-2 pt-1">
          <div>
            {(item || batch) && (
              <Button variant="danger" size="sm" disabled={busy} onClick={remove}>删除</Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="soft" onClick={close}>取消</Button>
            <Button type="submit" loading={busy} variant="primary">保存</Button>
          </div>
        </div>
      </form>
    </ResponsiveModal>
  )
}
