import fs from 'node:fs'
import path from 'node:path'
import { clientImportCycles } from './client-import-cycles.mjs'

const repoRoot = process.cwd()

const RULES = [
  { dir: 'client/src', match: /Page\.tsx$/, maxLines: 180, label: 'Client Page' },
  { dir: 'client/src', match: /\.tsx$/, exclude: /Page\.tsx$/, maxLines: 220, label: 'Client Component' },
  { dir: 'client/src', match: /\.ts$/, exclude: /\.test\.ts$|\.d\.ts$/, maxLines: 280, label: 'Client Module' },
  { dir: 'backend/internal', match: /\.go$/, exclude: /_test\.go$/, maxLines: 320, label: 'Go Internal File' },
]

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'generated') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

function countLines(file) {
  const content = fs.readFileSync(file, 'utf8')
  if (!content.length) return 0
  return content.split(/\r?\n/).length - (content.endsWith('\n') ? 1 : 0)
}

const errors = []
const checked = new Set()

for (const rule of RULES) {
  const base = path.join(repoRoot, rule.dir)
  for (const file of walk(base)) {
    const rel = path.relative(repoRoot, file).replaceAll(path.sep, '/')
    if (checked.has(rel)) continue
    if (!rule.match.test(rel)) continue
    if (rule.exclude?.test(rel)) continue
    checked.add(rel)
    const lines = countLines(file)
    if (lines > rule.maxLines) {
      errors.push(`[LINE LIMIT] ${rel}: ${lines} lines (max ${rule.maxLines} for ${rule.label})`)
    }
  }
}

// Enforce true modularity & forbid forbidden patterns on frontend
const featuresDir = path.join(repoRoot, 'client/src/features')
if (fs.existsSync(featuresDir)) {
  for (const entry of fs.readdirSync(featuresDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const modDir = path.join(featuresDir, entry.name)
    const srcFiles = fs.readdirSync(modDir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f))
    if (srcFiles.length < 3) {
      errors.push(`[MODULE DEPTH] client/src/features/${entry.name}: ${srcFiles.length} source files (min 3)`)
    }
  }

  const importRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](@\/features\/([^/'"]+)\/([^'"]+))['"]/g
  for (const file of walk(featuresDir)) {
    if (!/\.(ts|tsx)$/.test(file) || /\.test\.(ts|tsx)$/.test(file)) continue
    const rel = path.relative(repoRoot, file).replaceAll(path.sep, '/')
    const owner = rel.split('/')[3]
    const content = fs.readFileSync(file, 'utf8')
    let match
    while ((match = importRegex.exec(content)) !== null) {
      const targetFeature = match[2]
      const targetSubpath = match[3]
      if (targetFeature !== owner && targetSubpath !== 'index' && targetSubpath !== 'index.ts') {
        errors.push(`[BOUNDARY] ${rel} imports private path "${match[1]}" from feature "${targetFeature}"`)
      }
    }
  }
}

const clientFiles = walk(path.join(repoRoot, 'client/src'))
errors.push(...clientImportCycles(repoRoot, clientFiles))
for (const file of clientFiles) {
  if (!/\.(ts|tsx)$/.test(file) || /\.test\.(ts|tsx)$/.test(file)) continue
  const rel = path.relative(repoRoot, file).replaceAll(path.sep, '/')
  const content = fs.readFileSync(file, 'utf8')
  if (/\bwindow\.confirm\s*\(|(^|[^.\w])confirm\s*\(\s*['"`]/.test(content)) {
    errors.push(`[NATIVE CONFIRM] ${rel} uses browser confirm(); use useConfirm() AlertDialog instead`)
  }
  if (/preserveAspectRatio\s*=\s*['"]none['"]/.test(content)) {
    errors.push(`[DISTORTED SVG] ${rel} uses preserveAspectRatio="none"; use measured SVG width without distortion`)
  }
  if (rel !== 'client/src/features/identity/AuthCard.tsx' && /\bautoFocus\b/.test(content)) {
    errors.push(`[NO AUTOFOCUS] ${rel} uses autoFocus; wait for user tap so mobile keyboards do not pop up on open`)
  }
}

// Enforce backend module isolation, minimum module depth, zero dot-imports & zero panic control flow
const goModulesDir = path.join(repoRoot, 'backend/internal/modules')
if (fs.existsSync(goModulesDir)) {
  for (const entry of fs.readdirSync(goModulesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const modDir = path.join(goModulesDir, entry.name)
    const goFiles = fs.readdirSync(modDir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'))
    if (goFiles.length < 3) {
      errors.push(`[GO MODULE DEPTH] backend/internal/modules/${entry.name}: ${goFiles.length} .go files (min 3)`)
    }
  }

  const allowedCross = new Set([
    'widgets->accounts', 'widgets->analytics', 'widgets->budgets', 'widgets->inventory', 'widgets->liabilities', 'widgets->ledger', 'widgets->identity',
    'analytics->ledger', 'analytics->accounts', 'analytics->catalog',
    'budgets->ledger', 'budgets->catalog',
    'liabilities->accounts', 'liabilities->ledger',
    'ledger->accounts', 'ledger->catalog', 'ledger->notifications',
    'inventory->notifications',
    'ai->catalog', 'ai->accounts',
    'ops->identity', 'ops->accounts', 'ops->catalog', 'ops->ledger', 'ops->budgets', 'ops->liabilities', 'ops->inventory', 'ops->ai', 'ops->notifications',
    'identity->catalog',
    'webhooks->ai', 'webhooks->ledger',
    'sync->accounts', 'sync->catalog', 'sync->budgets', 'sync->ledger', 'sync->liabilities', 'sync->inventory',
  ])
  const goImportRegex = /"sky-ledger\/internal\/modules\/([^"/]+)/g
  for (const file of walk(goModulesDir)) {
    if (!file.endsWith('.go') || file.endsWith('_test.go')) continue
    const rel = path.relative(repoRoot, file).replaceAll(path.sep, '/')
    const owner = rel.split('/')[3]
    const content = fs.readFileSync(file, 'utf8')
    let match
    while ((match = goImportRegex.exec(content)) !== null) {
      const target = match[1]
      if (target !== owner && !allowedCross.has(`${owner}->${target}`)) {
        errors.push(`[GO BOUNDARY] ${rel}: disallowed import "${owner}" -> "${target}"`)
      }
    }
  }
}

for (const file of walk(path.join(repoRoot, 'backend/internal'))) {
  if (!file.endsWith('.go') || file.endsWith('_test.go')) continue
  const rel = path.relative(repoRoot, file).replaceAll(path.sep, '/')
  const content = fs.readFileSync(file, 'utf8')
  if (/\.\s+"sky-ledger\//.test(content)) {
    errors.push(`[GO DOT IMPORT] ${rel} uses dot-import; use explicit package qualifier`)
  }
  if (/\bpanic\s*\(/.test(content)) {
    errors.push(`[GO PANIC] ${rel} uses panic(); return explicit errors`)
  }
}

if (errors.length > 0) {
  console.error(`Architecture check FAILED (${errors.length} issue(s)):`)
  for (const err of errors) console.error('  ' + err)
  process.exit(1)
}
console.log(`Architecture check PASSED (${checked.size} files verified).`)
