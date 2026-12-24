import { useState, type FormEvent } from "react"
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
    const body =
      mode === "补货" || batch
        ? lot
        : {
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
    if (mode === "补货" || batch) {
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

  return (
    <ResponsiveModal title={mode} onClose={close}>
      <form className="grid grid-cols-2 gap-3" onSubmit={submit}>
        {(mode === "新增物品" || item) && (
          <>
            <InventoryImagePicker
              itemId={item?.id}
              existingUrl={item?.image_url}
              pending={pendingImage}
              removed={removeImage}
              disabled={busy}
              onSelect={(img) => {
                setPendingImage(img)
                setRemoveImage(false)
              }}
              onRemove={() => {
                setPendingImage(null)
                setRemoveImage(true)
              }}
              onError={setError}
            />
            <Field label="物品名称">
              <Input name="name" required defaultValue={item?.name ?? seed?.name} placeholder="如：布洛芬缓释胶囊" />
            </Field>
            <Field label="单位">
              <Input name="unit" required defaultValue={item?.unit ?? seed?.unit ?? (seed?.is_medicine ? "盒" : "件")} placeholder="盒 / 瓶 / 件" />
            </Field>
            <Field label="分类">
              <Input name="category" defaultValue={item?.category ?? seed?.category} placeholder="如：常备药" />
            </Field>
            <Field label="条码">
              <Input name="barcode" defaultValue={item?.barcode} placeholder="可选" />
            </Field>
            <label className={toggleCls}>
              <span>放入药箱</span>
              <Switch checked={medicine} onCheckedChange={setMedicine} />
            </label>
            <label className={toggleCls}>
              <span>加入待买</span>
              <Switch checked={restock} onCheckedChange={setRestock} />
            </label>
            <Field label="备注" className="col-span-2">
              <Input name="note" defaultValue={item?.note ?? seed?.note} placeholder="可选" />
            </Field>
          </>
        )}
        {!item && (
          <>
            <Field label="数量">
              <Input required type="number" step="any" min={0} name="quantity" defaultValue={batch?.quantity ?? seed?.quantity ?? 1} />
            </Field>
            <Field label="位置">
              <Input name="location" defaultValue={batch?.location} placeholder="如：客厅药箱" />
            </Field>
            <Field label="开封日期">
              <DatePicker allowClear value={opened} onChange={setOpened} />
            </Field>
            <Field label="到期日期">
              <DatePicker allowClear value={expires} onChange={setExpires} />
            </Field>
            <Field label="批次备注" className="col-span-2">
              <Input name="batchNote" defaultValue={batch?.note} placeholder="可选" />
            </Field>
          </>
        )}
        {expense > 0 && (
          <label className={toggleCls + " col-span-2"}>
            <span>保存后同步记支出 ¥{decimal(expense)}</span>
            <Switch aria-label={`保存后同步记支出 ¥${decimal(expense)}`} disabled={busy}
              checked={recordExpense} onCheckedChange={setRecordExpense} />
          </label>
        )}
        {error && (
          <p role="alert" className="col-span-2 m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">
            {error}
          </p>
        )}
        <div className="col-span-2 mt-1 flex items-center justify-between gap-2 pt-1">
          <div>
            {(item || batch) && (
              <Button variant="danger" size="sm" disabled={busy} onClick={remove}>
                删除
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="soft" onClick={close}>
              取消
            </Button>
            <Button type="submit" loading={busy} variant="primary">
              保存
            </Button>
          </div>
        </div>
      </form>
    </ResponsiveModal>
  )
}
