import { Button, ResponsiveModal } from "@/components/ui"
import { AiProviderCard } from "@/features/settings"

export function AiProviderSettingsDialog({ onReturn }: { onReturn: () => void }) {
  return (
    <ResponsiveModal
      title="AI 快记 · 服务商"
      onClose={onReturn}
      footer={<Button variant="primary" size="lg" className="w-full" onClick={onReturn}>返回记账</Button>}
    >
      <p className="mb-3 text-[13px] leading-5 text-[var(--muted)]">
        请选择默认服务商并允许发送账单内容。识别小票需使用视觉模型。返回草稿后，点击「确认识别」才会发送。
      </p>
      <AiProviderCard onConfigured={onReturn} />
    </ResponsiveModal>
  )
}
