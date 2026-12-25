import { useCallback, useEffect, useRef, useState } from "react"
import { CloudUpload } from "lucide-react"
import { BentoCard, BentoGrid, PageTopBar } from "@/components/bento"
import { Badge, Button, HelpTip, useConfirm } from "@/components/ui"
import { useLedgerReplacement } from "@/features/identity"
import { currentBook, isBookMember, sessionVersion, assertSession } from "@/platform/bookSession"
import { getActiveSyncUser, server } from "@/platform/bridge"
import { checkQueue } from "@/platform/ledgerGuard"
import { dateText, protocols, remote, type Config, type Preview, type RemoteFile } from "./api"
import { RemoteForm } from "./RemoteForm"
import { RemoteList } from "./RemoteList"

export function RemotePage() {
  const book = currentBook()
  const owner = !isBookMember() && book.role === "owner"
  const [config, setConfig] = useState<Config>()
  const [edit, setEdit] = useState(false)
  const [files, setFiles] = useState<RemoteFile[]>()
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [warning, setWarning] = useState("")
  const replace = useLedgerReplacement()
  const ask = useConfirm()
  const active = useRef(false)
  const mounted = useRef(true)

  function configure(next: Config) {
    setConfig(next)
    setEdit(!next.revision)
    setFiles(undefined)
    setPreview(undefined)
  }

  const loadConfig = useCallback(() => {
    if (!owner) return () => {}
    let cancelled = false
    setError("")
    remote.config().then((c) => { if (!cancelled) configure(c) })
      .catch((e) => { if (!cancelled) setError(e instanceof TypeError ? "连接账本服务失败，请联网后重试。" : e.message) })
    return () => { cancelled = true }
  }, [owner])

  useEffect(() => {
    mounted.current = true
    const cancel = loadConfig()
    return () => { cancel(); mounted.current = false }
  }, [loadConfig])

  function run(action: string, fn: () => Promise<string | void>) {
    if (active.current) return
    active.current = true
    setBusy(action)
    setError("")
    setNotice("")
    if (action !== "restore") setPreview(undefined)
    void fn().then((text) => { if (text) setNotice(text) }).catch((e) => {
      if (e instanceof TypeError) setError("未收到服务器确认，请刷新核对后再操作。")
      else setError(e instanceof Error ? e.message : "操作失败，请重试。")
    }).finally(() => { active.current = false; setBusy("") })
  }

  function restore(item: Preview) {
    if (!config || item.book_id !== book.id) return
    run("restore", async () => {
      const result = await replace({
        action: "remote", name: dateText(item.file.exported_at) + " · " + item.file.sha256.slice(0, 12),
        restore: async () => {
          try {
            return await remote.restore(config.revision, item)
          } catch (e) {
            setPreview(undefined)
            if (e instanceof TypeError || e instanceof SyntaxError) setWarning("未收到恢复确认，请联网后刷新核对账本，勿重复提交。")
            throw e
          }
        },
      })
      if (result?.warning) setWarning(result.warning)
      else if (result) location.reload()
    })
  }

  if (!owner) return <p role="alert">仅账本所有者可管理远程备份。</p>
  const revision = config?.revision || ""
  const secure = config?.secure_transport && (server() ? server().startsWith("https://") : location.protocol === "https:")
  const refresh = <Button variant="soft" size="sm" onClick={() => location.reload()}>刷新账本</Button>
  return (
    <>
      <PageTopBar title="远程备份">
        <Badge tone="neutral">{book.name}</Badge>
        <HelpTip label="加密备份与恢复说明" align="end">
          仅在手动上传时加密备份服务器数据。请离线妥善保管服务器加密密钥与账本 ID，换机恢复需同时提供两者。
        </HelpTip>
      </PageTopBar>
      {warning ? <BentoCard><p role="alert" className="mb-3 text-sm">{warning}</p>{refresh}</BentoCard> : (
        <>
          {error && (
            <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-slot)] bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
              <span>{error}</span>
              <div className="flex items-center gap-2">
                {!config && <Button variant="soft" size="sm" onClick={() => loadConfig()}>重试</Button>}
                {refresh}
              </div>
            </div>
          )}
          {notice && <p role="status" className="mb-3 text-sm">{notice}</p>}
          {!config && !error && <p role="status" className="mt-4 text-sm text-[var(--muted)]">正在读取连接设置…</p>}
          {config && <BentoGrid>
            <BentoCard title="存储位置" action={!edit && secure &&
              <Button variant="ghost" disabled={!!busy} onClick={() => { setEdit(true); setPreview(undefined); setNotice(""); setError("") }}>修改连接</Button>}>
              {!secure && <p role="alert" className="mb-3 text-sm text-[var(--danger)]">当前连接未使用 HTTPS，有数据泄露风险。请通过 HTTPS 访问账本服务后再填写凭据。</p>}
              {edit && secure && <RemoteForm config={config} busy={!!busy} onCancel={() => { setEdit(false); setError("") }}
                onSave={(settings) => run("save", async () => { configure(await remote.save(settings)); return "连接设置已加密保存。" })} />}
              {!edit && (
                <div className="grid gap-3 text-sm">
                  <div className="break-all">
                    <div className="font-medium">{protocols[config.kind]} · 凭据已加密{config.allow_private_ip && " · 允许私网"}</div>
                    <p className="mt-1 text-[var(--muted)]">{[config.endpoint, config.bucket, config.prefix].filter(Boolean).join("/")}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={!!busy} loading={busy === "upload"} variant="primary" onClick={() => run("upload", async () => {
                      const version = sessionVersion()
                      const user = getActiveSyncUser()
                      if (!user) throw Error("请重新登录后上传。")
                      await checkQueue(server(), user)
                      assertSession(version)
                      if (!mounted.current || user !== getActiveSyncUser()) throw Error("账本已切换，请重新确认。")
                      const file = await remote.upload(revision)
                      setFiles(undefined)
                      return "已加密上传 " + dateText(file.exported_at) + " 的备份。"
                    })}><CloudUpload size={16} />立即上传</Button>
                    <Button disabled={!!busy} loading={busy === "test"} onClick={() => run("test", async () => {
                      await remote.test(revision)
                      return "连接成功，可读取远端目录。"
                    })}>测试连接</Button>
                    <Button variant="ghost" disabled={!!busy} onClick={() => run("remove", async () => {
                      if (await ask({ title: "断开远端连接？", description: "删除当前账本保存的连接和凭据，远端备份文件会保留。", destructive: true, confirmLabel: "断开连接" })) {
                        configure(await remote.remove(revision))
                        return "已断开远端连接。"
                      }
                    })}>断开连接</Button>
                  </div>
                </div>
              )}
            </BentoCard>
            {!edit && <RemoteList items={files} book={book.name} busy={busy} preview={preview} onRestore={restore}
              onList={() => run("list", async () => { setFiles((await remote.list(revision)).items) })}
              onPreview={(file) => run(file.name, async () => {
                const item = await remote.preview(revision, file.name)
                if (item.book_id !== book.id || item.file.name !== file.name || item.file.sha256 !== file.sha256) throw Error("预览与所选备份不匹配。")
                setPreview(item)
              })} />}
          </BentoGrid>}
        </>
      )}
    </>
  )
}
