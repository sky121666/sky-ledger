import { createElement, Fragment } from "react"
import { PageTopBar } from "@/components/bento"
import { CatalogIconManager } from "./CatalogIconManager"
import { NotificationCenterCard } from "./NotificationCenterCard"
import { WebhookTokenCard } from "./WebhookTokenCard"

export function CatalogTool() {
  return createElement(
    Fragment,
    null,
    createElement(PageTopBar, { title: "分类与标签" }),
    createElement(CatalogIconManager),
  )
}

export function WebhooksTool() {
  return createElement(
    Fragment,
    null,
    createElement(PageTopBar, { title: "快捷指令 Webhook" }),
    createElement(WebhookTokenCard),
  )
}

export function NotificationsTool() {
  return createElement(
    Fragment,
    null,
    createElement(PageTopBar, { title: "消息通知" }),
    createElement(NotificationCenterCard),
  )
}
