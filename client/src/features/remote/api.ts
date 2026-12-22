import { api } from "@/platform/bridge"

export type Destination = {
  revision: string
  kind: "s3" | "webdav"
  endpoint: string
  bucket: string
  region: string
  prefix: string
  allow_private_ip: boolean
}
export type Config = Destination & { secure_transport: boolean }
export type Credentials = { username: string; secret: string }
export type RemoteFile = {
  name: string
  exported_at: string
  size_bytes: number
  sha256: string
}
export type Preview = {
  file: RemoteFile
  book_id: string
  counts: Record<string, number>
  token: string
  expires_at: string
}
export const protocols = { webdav: "WebDAV", s3: "兼容 S3" }
export const dateText = (date: string) => new Date(date).toLocaleString("zh-CN", { hour12: false })

const base = "backup/remote/"
const config = base + "config"
export const remote = {
  config: (): Promise<Config> => api(config),
  save: (body: Destination & Credentials): Promise<Config> => api(config, "PUT", body),
  remove: (revision: string): Promise<Config> => api(config, "DELETE", { revision }),
  test: (revision: string): Promise<{ ok: boolean }> => api(base + "test", "POST", { revision }),
  list: (revision: string): Promise<{ items: RemoteFile[] }> => api(base + "list", "POST", { revision }),
  upload: (revision: string): Promise<RemoteFile> => api(base + "upload", "POST", { revision }),
  preview: (revision: string, name: string): Promise<Preview> => api(base + "preview", "POST", { revision, name }),
  restore: (revision: string, { file, token }: Preview): Promise<{ counts: Record<string, number> }> =>
    api(base + "restore", "POST", { revision, name: file.name, token, confirm: true }),
}
