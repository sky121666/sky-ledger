import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(new URL('../client/package.json', import.meta.url))
const ts = require('typescript')

function runtimeGraph(root, files) {
  const client = path.join(root, 'client')
  const config = ts.getParsedCommandLineOfConfigFile(path.join(client, 'tsconfig.json'), {
    noEmit: false,
    noEmitOnError: false,
    allowJs: true,
    outDir: path.join(client, 'dist'),
  }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (error) => { throw new Error(error.messageText) },
  })
  if (config.errors.length) {
    throw new Error(config.errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join('\n'))
  }
  const sources = files.filter((file) => {
    const name = path.relative(client, file).replaceAll(path.sep, '/')
    return /\.[cm]?[jt]sx?$/.test(name) && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$|\/(?:__tests__|tests?|specs?)\//.test(name)
  })
  const graph = new Map(sources.map((file) => [file, []]))
  const program = ts.createProgram(sources, config.options)
  const canonical = ts.sys.useCaseSensitiveFileNames ? (file) => file : (file) => file.toLowerCase()
  const cache = ts.createModuleResolutionCache(client, canonical, config.options)

  // Inspect the in-memory JS after TS elides type references, including implicit ones.
  // Top-level declarations exclude lazy import() calls. The original node gives the source line.
  function collect(source) {
    const edges = graph.get(path.normalize(source.fileName))
    if (!edges) return source
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue
      const { moduleSpecifier } = statement
      const original = ts.getOriginalNode(statement)
      if (!moduleSpecifier || original.pos < 0) continue
      const { resolvedModule } = ts.resolveModuleName(moduleSpecifier.text, source.fileName, config.options, ts.sys, cache)
      if (!resolvedModule) continue
      const to = path.normalize(resolvedModule.resolvedFileName)
      if (!graph.has(to)) continue
      const line = source.getLineAndCharacterOfPosition(original.getStart(source)).line + 1
      edges.push({ to, line })
    }
    return source
  }
  const result = program.emit(undefined, () => {}, undefined, false, { after: [() => collect] })
  if (result.emitSkipped) throw new Error('TypeScript skipped emit during client import analysis')
  return graph
}

// Find one concrete closed path per strongly connected component, including self-imports.
function cyclePath(graph, members, root) {
  const start = members[0]
  const component = new Set(members)
  const paths = new Map([[start, []]])
  const relative = (file) => path.relative(root, file).replaceAll(path.sep, '/')
  for (const [file, prefix] of paths) {
    for (const { to, line } of graph.get(file)) {
      const steps = [...prefix, `${relative(file)}:${line}`]
      if (to === start) return [...steps, relative(start)].join(' → ')
      if (component.has(to) && !paths.has(to)) paths.set(to, steps)
    }
  }
}

export function clientImportCycles(root, files) {
  const graph = runtimeGraph(root, files)
  const errors = []
  const index = new Map()
  const low = new Map()
  const active = new Set()
  const stack = []
  function visit(file) {
    index.set(file, index.size)
    low.set(file, index.get(file))
    stack.push(file)
    active.add(file)
    for (const { to } of graph.get(file)) {
      if (!index.has(to)) {
        visit(to)
        low.set(file, Math.min(low.get(file), low.get(to)))
      } else if (active.has(to)) {
        low.set(file, Math.min(low.get(file), index.get(to)))
      }
    }
    if (index.get(file) !== low.get(file)) return
    const members = []
    let popped
    do {
      popped = stack.pop()
      active.delete(popped)
      members.push(popped)
    } while (popped !== file)
    if (members.length > 1 || graph.get(file).some(({ to }) => to === file)) {
      errors.push(`[IMPORT CYCLE] ${members.length} file(s): ${cyclePath(graph, members.sort(), root)}`)
    }
  }
  for (const file of graph.keys()) if (!index.has(file)) visit(file)
  return errors
}
