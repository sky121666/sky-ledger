import { describe, expect, it } from "vitest"
import { decodeCsvBytes } from "@/features/ledger/api"
import { CHANNEL_META, CHANNEL_ORDER } from "./notificationConfig"
import { buildCurlSnippet, buildShortcutConfig } from "./webhookApi"

describe("notification channels and webhook helpers", () => {
  it("registers all 8 outbound notification channels", () => {
    expect(CHANNEL_ORDER).toEqual(["webhook", "bark", "feishu", "wecom", "dingtalk", "email", "wechat_mp", "telegram"])
    for (const key of CHANNEL_ORDER) {
      expect(CHANNEL_META[key].label.length).toBeGreaterThan(0)
      expect(CHANNEL_META[key].Icon).toBeDefined()
    }
    expect(CHANNEL_META.telegram.label).toBe("Telegram 机器人")
  })

  it("builds valid curl and iOS shortcut payloads", () => {
    const curl = buildCurlSnippet("sky_wh_demo")
    expect(curl).toContain("Authorization: Bearer sky_wh_demo")
    expect(curl).toContain("/api/v1/webhooks/quick-record")

    const shortcut = JSON.parse(buildShortcutConfig("sky_wh_demo")) as {
      method: string
      headers: Record<string, string>
      body: { text: string }
    }
    expect(shortcut.method).toBe("POST")
    expect(shortcut.headers.Authorization).toBe("Bearer sky_wh_demo")
    expect(shortcut.body.text).toBeTruthy()
  })

  it("decodes UTF-8 and falls back to GB18030 for Alipay CSV exports", () => {
    const utf8 = new TextEncoder().encode("交易时间,收/支,金额\n2026-12-20,支出,12.50")
    expect(decodeCsvBytes(utf8.buffer)).toContain("交易时间")

    // GBK/GB18030 bytes for "支出" (D6 A7 B3 F6)
    const gbkBytes = new Uint8Array([0xd6, 0xa7, 0xb3, 0xf6])
    expect(decodeCsvBytes(gbkBytes.buffer)).toBe("支出")
  })
})
