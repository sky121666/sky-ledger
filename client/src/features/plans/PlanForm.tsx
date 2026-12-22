import { useId, useState, type ReactNode } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { decimal, makeIdempotencyKey, useApp } from "@/core"
import { Button, EmptyState, Field, Input, ResponsiveModal, Skeleton } from "@/components/ui"
import { usePlanWrite, type Write } from "./api"

export function LoadState({ query }: { query: Pick<UseQueryResult, "error" | "refetch"> }) {
  if (!query.error) return <Skeleton className="h-28" />
  return (
    <EmptyState kind="failed" title={query.error.message}
      action={<Button onClick={() => query.refetch()}>重新加载</Button>} />
  )
}

export function Amount({ value, label = "金额（元）" }: { value?: number; label?: string }) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <Field label={label}>
      <Input name="amount" required type={hidden ? "password" : "text"} autoComplete="off"
        placeholder="0.00" inputMode="decimal" defaultValue={value ? decimal(value) : ""} />
    </Field>
  )
}

export function PlanForm({ title, children, build, close }: {
  title: string
  children: ReactNode
  build: (form: FormData, key: string) => Write
  close: () => void
}) {
  const id = useId()
  const [key] = useState(makeIdempotencyKey)
  const { busy, error, submit } = usePlanWrite()
  return (
    <ResponsiveModal title={title} onClose={() => !busy && close()}
      footer={<div className="flex items-center justify-end gap-2">
        <Button variant="soft" disabled={busy} onClick={close}>返回</Button>
        <Button form={id} type="submit" variant="primary" loading={busy}>保存</Button>
      </div>}>
      <form id={id} className="grid gap-3.5 text-sm" onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        void submit(() => build(form, key), close)
      }}>
        {children}
        {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
      </form>
    </ResponsiveModal>
  )
}
