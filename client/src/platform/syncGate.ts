// 仅管理当前标签页。替换账本在锁内另查持久化队列，避免尚未完成的写入跨越账本边界。
let replacing = false
let writers = 0

export function isReplacingLedger() {
  return replacing
}

export async function writeLedger<T>(action: () => Promise<T>): Promise<T> {
  if (replacing) throw Error("正在替换账本，暂时无法保存，请稍后重试")
  writers++
  try {
    return await action()
  } finally {
    writers--
  }
}

export async function replaceLedger<T>(action: () => Promise<T>): Promise<T> {
  if (replacing || writers) throw Error("账本操作尚未完成，暂时无法替换，请稍后重试")
  replacing = true
  try {
    return await action()
  } finally {
    replacing = false
  }
}
