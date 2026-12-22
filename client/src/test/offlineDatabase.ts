import { vi } from "vitest"

// jsdom 不自带 IndexedDB。按事务排队，隔离尚未提交的写入，允许在请求成功后注入回滚。
type Row = { key: string; scope: string }
type Request = { result?: unknown; error?: DOMException; onsuccess?: () => void; onerror?: () => void }
type Failure = "open" | "blocked" | "read" | "put" | "quota" | "abort" | "hold"

export function stubOfflineDatabase() {
  const stores = new Map<string, Map<string, Row>>()
  let tail = Promise.resolve()
  const control = {
    failNext: undefined as Failure | undefined,
    resume: undefined as (() => void) | undefined,
  }
  function take(failure: Failure) {
    if (failure !== control.failNext) return false
    control.failNext = undefined
    return true
  }
  function transaction(name: string) {
    const tasks: Array<() => void> = []
    let rows: Map<string, Row>
    let aborted = false
    function request(fn: () => unknown): Request {
      const req: Request = {}
      tasks.push(() => {
        try {
          req.result = structuredClone(fn())
        } catch (e) {
          req.error = e as DOMException
          req.onerror?.()
          return
        }
        req.onsuccess?.()
      })
      return req
    }
    const store = {
      index: () => ({
        openKeyCursor: (_range: null, direction: string) => {
          const req: Request = {}
          tasks.push(() => {
            const scopes = [...rows.values()].map(item => item.scope).sort()
            const keys = direction === "nextunique" ? [...new Set(scopes)] : scopes
            const advance = () => tasks.push(() => {
              req.result = keys.length ? { key: keys.shift(), continue: advance } : null
              req.onsuccess?.()
            })
            advance()
          })
          return req
        },
        getAllKeys: (scope: string) => request(() => [...rows.values()].filter((item) => item.scope === scope).map((item) => item.key)),
        getAll: (scope: string) => request(() => {
          if (take("read")) throw new DOMException("read", "UnknownError")
          return [...rows.values()].filter((item) => item.scope === scope)
        }),
      }),
      get: (k: string) => request(() => rows.get(k)),
      put: (row: Row) => request(() => {
        if (take("put")) throw new DOMException("write", "UnknownError")
        if (take("quota")) throw new DOMException("quota", "QuotaExceededError")
        rows.set(row.key, structuredClone(row))
        return row.key
      }),
      delete: (k: string) => request(() => { rows.delete(k) }),
    }
    const tx = {
      abort() { aborted = true },
      objectStore: () => store,
      onabort: () => {}, oncomplete: () => {},
    }
    tail = tail.then(async () => {
      rows = new Map(stores.get(name))
      while (tasks.length && !aborted) tasks.shift()!()
      if (take("hold")) await new Promise<void>((resolve) => { control.resume = resolve })
      if (aborted || take("abort")) return tx.onabort()
      stores.set(name, rows)
      tx.oncomplete()
    })
    return tx
  }

  vi.stubGlobal("indexedDB", {
    open() {
      const req: Request & { onblocked?: () => void } = { result: { transaction, close() {} } }
      queueMicrotask(() => {
        if (take("blocked")) req.onblocked?.()
        else if (take("open")) req.onerror?.()
        else req.onsuccess?.()
      })
      return req
    },
  })
  return control
}
