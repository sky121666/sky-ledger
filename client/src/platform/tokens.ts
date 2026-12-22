import { isBookMember, principalId, server, sessionCurrent } from "./bookSession"

const tokenKey = () => {
  const id = principalId()
  return id ? `sky_native_token_v3:${server()}:${isBookMember() ? "member" : "owner"}:${id}` : "sky_native_token_v2"
}

export function getAuthToken(): string | null {
  if (!sessionCurrent()) return null
  try {
    const persistent = localStorage.getItem(tokenKey())
    if (persistent) return persistent
    const legacy = !principalId() && sessionStorage.getItem("token")
    if (legacy) {
      setAuthToken(legacy)
      return legacy
    }
  } catch { /* 本机存储不可用 */ }
  return null
}

export function setAuthToken(token: string): void {
  if (!sessionCurrent()) return
  try {
    localStorage.setItem(tokenKey(), token)
    if (principalId()) localStorage.removeItem("sky_native_token_v2")
    sessionStorage.removeItem("token")
  } catch { throw Error("无法保存登录凭据，请检查本机存储权限") }
}

export function clearAuthToken(): void {
  if (!sessionCurrent()) return
  try {
    localStorage.removeItem(tokenKey())
    localStorage.removeItem("sky_native_token_v2")
    sessionStorage.removeItem("token")
  } catch { /* 本机存储不可用 */ }
}
