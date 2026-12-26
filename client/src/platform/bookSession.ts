import { Capacitor } from "@capacitor/core"
import { desktopLocalApi, hasLocalLedger, isDesktop } from "./desktopBridge"
import { android, clearPaymentScope } from "./ledgerNative"

export type Book = {
  id: string
  name: string
  kind: "personal" | "work" | "family" | "other"
  role: "owner" | "viewer" | "editor"
}

type Session = { id: number; member: boolean; nonce: string }
const main: Book = { id: "main", name: "主账本", role: "owner", kind: "personal" }

export function isMygoSameOrigin(): boolean {
  if (typeof window === "undefined" || typeof location === "undefined") return false
  return location.protocol === "mygo:" || location.hostname === "mygo.localhost" ||
    (Boolean(window.mygo) && location.hostname.endsWith(".localhost"))
}

export const hasLocalCore = () => hasLocalLedger() || isMygoSameOrigin()

export const mobile = Capacitor.isNativePlatform()
export const desktop = isDesktop() || isMygoSameOrigin()
export const native = desktop || mobile
function stored(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

// 原生服务器与账本均固定到当前文档。其他标签页更换身份时绝不能让旧表单跟随新 Cookie。
const origin = native ? stored("server") || "" : ""
export const server = () => origin
// 随机回环端口只用于请求，不参与会话、令牌或缓存键；MyGo 同源零端口模式直接走相对路径。
export const apiOrigin = () => origin || (desktop || isDesktop() ? desktopLocalApi() : "")
export const serverReady = () => !native || Boolean(origin) || hasLocalCore()
const sessionKey = "sky_book_session_v1:" + origin
const selectionKey = (native ? "sky_book_native_v1:" : "sky_book_tab_v1:") + origin
const selectionStore = () => native ? localStorage : sessionStorage
let nativeSelection = native ? stored(selectionKey) : null
let stamp = stored(sessionKey)
let closed = false
let generation = 0

function parseSession(raw: string | null): Session | undefined {
  try {
    const s = JSON.parse(raw || "null")
    if (Number.isSafeInteger(s?.id) && s.id >= 0 && typeof s.member === "boolean" && typeof s.nonce === "string" && s.nonce) return s
  } catch { /* 第一次登录时由服务器建立身份 */ }
}

export function validBook(book?: Book): book is Book {
  return !!book && typeof book.id === "string" && (book.id === "main" || /^[a-f0-9]{32}$/.test(book.id)) &&
    typeof book.name === "string" && !!book.name && ["owner", "editor", "viewer"].includes(book.role) &&
    ["personal", "family", "work", "other"].includes(book.kind)
}

let session = parseSession(stamp)
function ownerScope(host: string, user: number | string, id: string) {
  const prefix = host || "web"
  return id === "main" ? prefix + ":" + user : prefix + ":book:" + id + ":owner:" + user
}

function selectedBook(): Book {
  if (session?.id && !session.member && serverReady()) {
    try {
      const row = JSON.parse((native ? nativeSelection : sessionStorage.getItem(selectionKey)) || "null")
      if (row?.nonce === session.nonce && validBook(row.book) && row.book.role === "owner" &&
        (!native || row.scope === ownerScope(origin, session.id, row.book.id))) return row.book
    } catch { /* 未选择过账本 */ }
  }
  return main
}
let book = selectedBook()

export const currentBook = () => book
export const isBookMember = () => !!session?.member
export const principalId = () => session?.id || 0
export const isPrimaryBook = () => !isBookMember() && book.id === "main"
export const sessionVersion = () => generation
export const hasSessionMarker = () => stamp !== null

// 过期和强制退出必须立即使旧会话失效，即使本机通知插件不可用。
const releaseOnInvalidation = () => clearPaymentScope().catch(() => undefined)
if (!origin || !principalId() || !isPrimaryBook()) void releaseOnInvalidation()

export function sessionCurrent() {
  return !closed && (!native || (origin === (stored("server") || "") && nativeSelection === stored(selectionKey))) &&
    stored(sessionKey) === stamp
}
export function assertSession(version = generation) {
  if (version !== generation || !sessionCurrent()) throw Error("登录身份或账本已切换，请刷新页面")
}

function checkOtherTab() {
  if (closed || sessionCurrent()) return
  closed = true
  document.documentElement.style.visibility = "hidden"
  location.reload()
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", checkOtherTab)
  window.addEventListener("pageshow", checkOtherTab)
}

export function bookScope(host: string, user: number | "auth") {
  const who = user === "auth" ? "auth:" + (session?.nonce || "guest") + ":" + principalId() : user
  // 保留主用户主账本旧版 IndexedDB 主键。成员 ID 即使和主用户相等也使用不同的命名空间。
  if (!isBookMember()) return ownerScope(host, who, book.id)
  return (host || "web") + ":book:" + book.id + ":member:" + who
}

export function legacyPrefix(host: string, user: number) {
  return isPrimaryBook() ? `ledger:${host}:${user}:` : `ledger-book:${bookScope(host, user)}:`
}

// 只从本机队列的作用域识别账本，不能用扫描结果生成请求头或切换登录身份。
export function queuedBookId(key: string, legacy = false): string | undefined {
  const user = principalId()
  if (!user || isBookMember()) return
  if (legacy ? key.startsWith(`ledger:${origin}:${user}:`) : key === ownerScope(origin, user, "main")) return "main"
  const prefix = (legacy ? "ledger-book:" : "") + (origin || "web") + ":book:"
  if (!key.startsWith(prefix)) return
  const id = key.slice(prefix.length, prefix.length + 32)
  if (!/^[a-f0-9]{32}$/.test(id)) return
  const scope = ownerScope(origin, user, id)
  if (legacy ? key.startsWith(`ledger-book:${scope}:`) : key === scope) return id
}

function updateSession(id: number, member: boolean) {
  generation++
  session = { id, member, nonce: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-") }
  try {
    if (native) {
      localStorage.removeItem(selectionKey)
      nativeSelection = null
    }
    localStorage.setItem(sessionKey, JSON.stringify(session))
    stamp = stored(sessionKey)
    sessionStorage.removeItem("sky_book_tab_v1:" + origin)
    localStorage.removeItem("sky_auth_v2")
    localStorage.removeItem("sky_prefs_v2")
  } catch { /* 私密浏览仍可在当前页使用在线功能 */ }
  book = main
}

export function verifyPrincipal(id: number, shared?: Book, login = false) {
  assertSession()
  if (!Number.isSafeInteger(id) || id < 1 || (shared && (!validBook(shared) || shared.id === "main" ||
    shared.role === "owner" || shared.kind !== "family"))) throw Error("账本身份无效，请重新登录")
  if (!login && session?.id && (session.id !== id || session.member !== !!shared ||
    (shared && book.id !== "main" && shared.id !== book.id))) {
    // 即使 Cookie 在别处直接被替换，也不能沿用旧页面、查询缓存和写入队列。
    updateSession(0, false)
    closed = true
    void releaseOnInvalidation().then(() => location.reload())
    throw Error("登录身份已变更，请刷新页面")
  }
  if (login || !session?.id) {
    updateSession(id, !!shared)
    void releaseOnInvalidation()
  }
  if (shared) book = shared
}

export function forgetPrincipal(detached = false) {
  if (!sessionCurrent()) return
  if (session?.id) updateSession(0, false)
  if (!detached) void releaseOnInvalidation()
}

export function stageBook(next: Book, user: number, beforeCommit?: () => void) {
  assertSession()
  if (!session?.id || session.id !== user || isBookMember() || !validBook(next) || next.role !== "owner") {
    throw Error("无法确认账本权限，请刷新后重试")
  }
  const nonce = session.nonce
  const version = sessionVersion()
  const commit = () => {
    assertSession(version)
    beforeCommit?.()
    const scope = native ? ownerScope(origin, user, next.id) : undefined
    const { id, name, role, kind } = next
    if (id === "main") selectionStore().removeItem(selectionKey)
    else selectionStore().setItem(selectionKey, JSON.stringify({ nonce, scope, book: { id, name, role, kind } }))
    // 旧页面的延迟回调一律失效。只有新文档可以读取新选择。
    closed = true
  }
  if (android) return clearPaymentScope().then(commit)
  commit()
}
