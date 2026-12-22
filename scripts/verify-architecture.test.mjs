import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./verify-architecture.mjs', import.meta.url))

function check(t, sources) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-architecture-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const client = path.join(cwd, 'client')
  for (const [file, contents] of Object.entries(sources)) {
    const target = path.join(client, 'src', file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, contents)
  }
  fs.copyFileSync(new URL('../client/tsconfig.json', import.meta.url), path.join(client, 'tsconfig.json'))
  return spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
}

test('rejects static runtime cycles through aliases, barrels, explicit extensions and side effects', (t) => {
  const result = check(t, {
    'a.ts': 'import { type Name, value } from "@/group"\nexport function read(): Name { return value }',
    'group/index.ts': 'export * from "./nested.js"',
    'group/nested.tsx': 'export { type Name, value } from "../b.ts"',
    'b.ts': 'export type Name = string\nimport "./a"\nexport const value = "ledger"',
    'self.ts': 'import "./self"',
  })
  assert.equal(result.status, 1, result.stdout)
  assert.equal(result.stderr.match(/\[IMPORT CYCLE\]/g)?.length, 2, result.stderr)
  for (const location of ['a.ts:1', 'group/index.ts:1', 'group/nested.tsx:1', 'b.ts:2', 'self.ts:1']) {
    assert.ok(result.stderr.includes(location), result.stderr)
  }
})

test('ignores types, dynamic imports, comments and test-only modules', (t) => {
  const result = check(t, {
    'entry.ts': `
      import type { A } from "./back"
      import { type B } from "./back"
      import { C } from "./back"
      export type { D } from "./back"
      export { type E } from "./back"
      export type All = A | B | C | import("./back").D
      // import "./back"
      export const load = () => import("./back")
      export const label = 'export * from "./back"'
    `,
    'back.ts': 'import "./entry"\nexport type A = string\nexport type { A as B, A as C, A as D, A as E }',
    'test/setup.ts': 'import "./setup"',
    'example.test.tsx': 'import "./example.test"',
    'example.spec.ts': 'import "./example.spec"',
    'types.d.ts': 'import "./types"',
  })
  assert.equal(result.status, 0, result.stderr)
})
