import { useState, type FormEvent } from "react"
import { Button, DatePicker, Field, Input, ResponsiveModal, Switch, useConfirm } from "@/components/ui"
import { notify, save } from "@/core"
import { items, batches, type EditorState } from "./api"

export function InventoryModals({ editor, close }: { editor: EditorState; close: () => void }) {
  const { mode } = editor
  const item = editor.mode === "编辑物品" ? editor.item : undefined
  const batch = "batch" in editor ? editor.batch : undefined
  const [medicine, setMedicine] = useState(item?.is_medicine ?? false)
  const [restock, setRestock] = useState(item?.needs_restock ?? false)
  const [opened, setOpened] = useState(batch?.opened_on ?? "")
  const [expires, setExpires] = useState(batch?.expires_on ?? "")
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
    if (!Number.isFinite(quantity) || quantity < 0) return notify("库存不可为负数")
    if (mode === "补货" && !quantity) return notify("补货数量不可为零")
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
    if (!(await save(target, body, batch ? "PATCH" : item ? "PUT" : "POST", close))) setBusy(false)
  }
  async function remove() {
    if (await ask({ title: batch ? "删除批次？" : "删除物品及全部批次？", destructive: true, confirmLabel: "删除" }))
      await save(target, undefined, "DELETE", close)
  }
  return (
    <ResponsiveModal title={mode} onClose={close}>
      <form className="grid grid-cols-2 gap-3" onSubmit={submit}>
        {(mode === "新增物品" || item) && (
          <>
            <Field label="物品名称">
              <Input name="name" required defaultValue={item?.name} />
            </Field>
            <Field label="单位">
              <Input name="unit" required defaultValue={item?.unit ?? "件"} />
            </Field>
            <Field label="分类">
              <Input name="category" defaultValue={item?.category} />
            </Field>
            <Field label="条码">
              <Input name="barcode" defaultValue={item?.barcode} />
            </Field>
            <label className="flex items-center justify-between text-sm">
              放入药箱
              <Switch checked={medicine} onCheckedChange={setMedicine} />
            </label>
            <label className="flex items-center justify-between text-sm">
              加入待买
              <Switch checked={restock} onCheckedChange={setRestock} />
            </label>
            <Field label="备注" className="col-span-2">
              <Input name="note" defaultValue={item?.note} />
            </Field>
          </>
        )}
        {!item && (
          <>
            <Field label="数量">
              <Input required type="number" step="any" min={0} name="quantity" defaultValue={batch?.quantity ?? 1} />
            </Field>
            <Field label="位置">
              <Input name="location" defaultValue={batch?.location} />
            </Field>
            <Field label="开封日期">
              <DatePicker allowClear value={opened} onChange={setOpened} />
            </Field>
            <Field label="到期日期">
              <DatePicker allowClear value={expires} onChange={setExpires} />
            </Field>
            <Field label="批次备注" className="col-span-2">
              <Input name="batchNote" defaultValue={batch?.note} />
            </Field>
          </>
        )}
        <div className="col-span-2 flex justify-end gap-2 pt-2">
          {(item || batch) && (
            <Button variant="danger" disabled={busy} onClick={remove}>
              删除
            </Button>
          )}
          <Button type="submit" disabled={busy} variant="primary">
            保存
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  )
}
