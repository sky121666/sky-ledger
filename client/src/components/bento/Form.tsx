import { useState, type ReactNode } from "react"
import { cents, decimal, notify, type Row } from "@/core"
export type Field = [string, string, (string | Record<string, string>)?, unknown?, boolean?]
export function Fields({ fields, initial = {} }: { fields: Field[]; initial?: Row }) {
  return fields.map(([key, label, kind = "text", fallback, optional = false]) => {
    const value = initial[key] ?? fallback
    const props = {
      name: key,
      required: !optional && !label.endsWith("选填") && kind !== "checkbox",
      defaultValue: kind === "money" && typeof value === "number" ? decimal(value) : value,
    }
    return (
      <label key={key}>
        {label}
        {typeof kind === "object" ? (
          <select key={Object.keys(kind).join(",")} {...props}>
            {Object.entries(kind).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        ) : kind === "checkbox" ? (
          <input type="checkbox" name={key} defaultChecked={!!value} />
        ) : kind === "money" ? (
          <input {...props} placeholder="0.00" inputMode="decimal" />
        ) : (
          <input
            {...props}
            type={kind}
            minLength={kind === "password" && key.includes("password") ? 6 : undefined}
            placeholder={kind === "password" && key !== "current_password" ? "至少 6 位" : undefined}
          />
        )}
      </label>
    )
  })
}
export function payload(form: FormData, fields: Field[]) {
  const out: Row = {}
  for (const [key, , kind] of fields) {
    const value = String(form.get(key) ?? "").trim()
    out[key] =
      kind === "checkbox"
        ? form.has(key)
        : kind === "money"
          ? cents(value)
          : kind === "number" || key.endsWith("_id")
            ? Number(value)
            : kind === "password"
              ? form.get(key)
              : value
  }
  return out
}
export function Editor({
  fields,
  initial,
  submit,
  label = "保存",
  children,
}: {
  fields: Field[]
  initial?: Row
  submit: (data: Row) => unknown
  label?: string
  children?: ReactNode
}) {
  const [busy, set] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        set(true)
        try {
          await submit(payload(new FormData(e.currentTarget), fields))
        } catch (err) {
          notify(String(err))
        } finally {
          set(false)
        }
      }}
    >
      <Fields fields={fields} initial={initial} />
      {children}
      <button className="primary" disabled={busy}>
        {busy ? "处理中…" : label}
      </button>
    </form>
  )
}
