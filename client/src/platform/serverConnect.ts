import { requestAndroidLan } from "./android"

export type ServerInfo = {
  origin: string
  version?: string
  schema_version?: number
  db_driver?: string
  initialized?: boolean
}

export function normalizeServerUrl(raw: string): string {
  const value = raw.trim()
  const invalid = () => Error("请输入有效的 HTTP 或 HTTPS 地址，不能包含用户名或密码")
  if (
    !value ||
    /[\r\n\t\\]/.test(value) ||
    /^https?:(?!\/\/)/i.test(value) ||
    /^(javascript|data|file|ftp|mailto|blob):/i.test(value)
  ) {
    throw invalid()
  }
  let url: URL
  try {
    url = new URL(value.includes("://") ? value : "http://" + value)
  } catch {
    throw invalid()
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port === "0") throw invalid()
  return url.origin
}

const cancelled = () => Object.assign(Error("已取消连接检查"), { name: "AbortError" })

async function waitForAccess(request: Promise<{ granted: boolean }>, signal?: AbortSignal) {
  let abort!: () => void
  const cancellation = new Promise<never>((_, reject) => {
    abort = () => reject(cancelled())
    signal?.addEventListener("abort", abort, { once: true })
  })
  try {
    const { granted } = await Promise.race([request, cancellation])
    if (!granted) throw Error()
  } catch {
    if (signal?.aborted) throw cancelled()
    throw Error("连接局域网服务器需要本地网络权限，请在系统设置中允许访问附近的设备后重试")
  } finally {
    signal?.removeEventListener("abort", abort)
  }
}

export async function probeServer(raw: string, externalSignal?: AbortSignal): Promise<ServerInfo> {
  const origin = normalizeServerUrl(raw)
  if (externalSignal?.aborted) throw cancelled()
  const access = requestAndroidLan(origin)
  if (access) await waitForAccess(access, externalSignal)
  if (externalSignal?.aborted) throw cancelled()
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 6000)
  let connected = false
  try {
    const res = await fetch(origin + "/api/v1/health", {
      signal: controller.signal, credentials: "omit", cache: "no-store", redirect: "error",
    })
    connected = true
    if (!res.ok) throw Error("服务器响应异常（HTTP " + res.status + "）")
    const json = await res.json()
    if (json?.status !== "ok") throw Error("服务器健康检查未通过，请检查服务状态")
    const info: ServerInfo = { origin }
    if (typeof json.version === "string") info.version = json.version
    if (typeof json.schema_version === "number") info.schema_version = json.schema_version
    if (typeof json.db_driver === "string") info.db_driver = json.db_driver
    if (typeof json.initialized === "boolean") info.initialized = json.initialized
    return info
  } catch (error) {
    if (timedOut) throw Error("连接超时，请检查服务器地址和网络")
    if (externalSignal?.aborted) throw cancelled()
    if (error instanceof SyntaxError) throw Error("服务器返回的数据格式异常")
    if (!connected || error instanceof TypeError) throw Error("无法连接服务器，请检查地址和网络")
    throw error
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener("abort", onExternalAbort)
  }
}
