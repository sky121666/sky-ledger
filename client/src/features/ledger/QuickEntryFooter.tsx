import type { ReactNode } from "react"
import { Trash2 } from "lucide-react"
import { Button, Tip } from "@/components/ui"
import { useApp } from "@/core"
import { RuleFlywheelBanner, type FlywheelBannerCandidate } from "@/features/rules"
import type { Transaction } from "@/types/api"
import { AmountKeypad } from "./AmountKeypad"
import { QuickEntrySaved } from "./QuickEntrySaved"
import type { SavedEntry } from "./syncApi"

export function QuickEntryFooter({
  alert, blocked, formError, lastSaved, flywheelSuggestion, onDismissFlywheel, busy, onCorrect, dismissReceipt,
  onDelete, onContinue, emptyNext, submitting, formId, keypad,
}: {
  alert: ReactNode
  blocked: boolean
  formError: string
  lastSaved?: SavedEntry
  flywheelSuggestion?: FlywheelBannerCandidate
  onDismissFlywheel?: () => void
  busy: boolean
  onCorrect?: (tx: Transaction) => void
  dismissReceipt: () => void
  onDelete?: () => void
  onContinue?: () => void
  emptyNext: boolean
  submitting: boolean
  formId: string
  keypad?: {
    open: boolean
    value: string
    onChange: (value: string) => void
    onCollapse: () => void
  }
}) {
  const { user, prefs } = useApp()
  return (
    <div className="grid gap-2">
      {alert ?? (formError ? (
        <p role="alert" className="m-0 max-h-16 overflow-y-auto rounded-[var(--radius-slot)] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">{formError}</p>
      ) : lastSaved && (
        <QuickEntrySaved key={lastSaved.clientKey} user={user} saved={lastSaved} hidden={prefs.hide_amounts}
          disabled={busy} onEdit={onCorrect} onDismiss={dismissReceipt} />
      ))}
      {flywheelSuggestion && onDismissFlywheel && (
        <RuleFlywheelBanner suggestion={flywheelSuggestion} onDismiss={onDismissFlywheel} disabled={busy} />
      )}
      {keypad?.open ? (
        <AmountKeypad
          value={keypad.value}
          onChange={keypad.onChange}
          busy={busy}
          blocked={blocked}
          emptyNext={emptyNext}
          submitting={submitting}
          formId={formId}
          onContinue={onContinue}
          onDelete={onDelete}
          onCollapse={keypad.onCollapse}
        />
      ) : (
        <div className="flex items-center gap-2">
          {onDelete && (
            <Tip label="删除交易">
              <Button variant="danger" size="lg" aria-label="删除交易" disabled={busy || blocked}
                onClick={onDelete}><Trash2 size={16} /></Button>
            </Tip>
          )}
          {onContinue && (
            <Button variant="soft" size="lg" disabled={busy || emptyNext} onClick={onContinue}>保存并继续</Button>
          )}
          <Button variant="primary" size="lg" type="submit" form={formId} loading={submitting} disabled={busy || blocked || emptyNext} className="flex-1">保存</Button>
        </div>
      )}
    </div>
  )
}
