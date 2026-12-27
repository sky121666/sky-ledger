#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const UPDATE_GO_VERSION_RE = /\bcurrentVersion\s*=\s*"([^"]+)"/;
const BUILDINFO_GO_VERSION_RE = /\bdefaultVersion\s*=\s*"([^"]+)"/;

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

export function normalizeTag(tag) {
  return String(tag ?? '').trim().replace(/^[vV]/, '');
}

export function verifyVersions({ rootDir, tag = '' } = {}) {
  const errors = [];
  const checked = [];

  const versionFile = path.join(rootDir, 'VERSION');
  if (!fs.existsSync(versionFile)) {
    return { ok: false, version: null, checked, errors: ['Missing root VERSION file'] };
  }

  const expected = readText(versionFile).trim();
  if (!SEMVER_RE.test(expected)) {
    return {
      ok: false,
      version: expected,
      checked,
      errors: [`Invalid semver in VERSION: ${JSON.stringify(expected)}`],
    };
  }
  checked.push({ file: 'VERSION', version: expected });

  const mygoPath = path.join(rootDir, 'desktop/mygo.json');
  if (!fs.existsSync(mygoPath)) {
    errors.push('Missing desktop/mygo.json');
  } else {
    try {
      const mygo = JSON.parse(readText(mygoPath));
      const actual = typeof mygo.version === 'string' ? mygo.version.trim() : '';
      checked.push({ file: 'desktop/mygo.json', version: actual });
      if (actual !== expected) {
        errors.push(`desktop/mygo.json version (${actual || '<missing>'}) != VERSION (${expected})`);
      }
    } catch (err) {
      errors.push(`Failed to parse desktop/mygo.json: ${err.message}`);
    }
  }

  const updateGoPath = path.join(rootDir, 'desktop/update.go');
  if (!fs.existsSync(updateGoPath)) {
    errors.push('Missing desktop/update.go');
  } else {
    const match = readText(updateGoPath).match(UPDATE_GO_VERSION_RE);
    const actual = match ? match[1].trim() : '';
    checked.push({ file: 'desktop/update.go', version: actual });
    if (!match) {
      errors.push('desktop/update.go missing currentVersion declaration');
    } else if (actual !== expected) {
      errors.push(`desktop/update.go currentVersion (${actual}) != VERSION (${expected})`);
    }
  }

  const buildInfoGoPath = path.join(rootDir, 'backend/internal/platform/buildinfo/buildinfo.go');
  if (!fs.existsSync(buildInfoGoPath)) {
    errors.push('Missing backend/internal/platform/buildinfo/buildinfo.go');
  } else {
    const match = readText(buildInfoGoPath).match(BUILDINFO_GO_VERSION_RE);
    const actual = match ? match[1].trim() : '';
    checked.push({ file: 'backend/internal/platform/buildinfo/buildinfo.go', version: actual });
    if (!match) {
      errors.push('backend/internal/platform/buildinfo/buildinfo.go missing defaultVersion declaration');
    } else if (actual !== expected) {
      errors.push(`backend/internal/platform/buildinfo/buildinfo.go defaultVersion (${actual}) != VERSION (${expected})`);
    }
  }

  const clientPkgPath = path.join(rootDir, 'client/package.json');
  if (fs.existsSync(clientPkgPath)) {
    try {
      const pkg = JSON.parse(readText(clientPkgPath));
      if (pkg.version !== undefined && pkg.version !== null && String(pkg.version).trim() !== '') {
        const actual = String(pkg.version).trim();
        checked.push({ file: 'client/package.json', version: actual });
        if (actual !== expected) {
          errors.push(`client/package.json version (${actual}) != VERSION (${expected})`);
        }
      }
    } catch (err) {
      errors.push(`Failed to parse client/package.json: ${err.message}`);
    }
  }

  if (tag && String(tag).trim() !== '') {
    const normalized = normalizeTag(tag);
    checked.push({ file: 'git-tag', version: normalized });
    if (normalized !== expected) {
      errors.push(`Git tag (${tag}) does not match VERSION (${expected})`);
    }
  }

  return { ok: errors.length === 0, version: expected, checked, errors };
}

function parseCliArgs(argv) {
  let tag = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --tag');
      }
      tag = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--tag=')) {
      tag = arg.slice('--tag='.length);
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: node scripts/verify-version.mjs [--tag vX.Y.Z]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { tag };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    const { tag } = parseCliArgs(process.argv.slice(2));
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const rootDir = path.resolve(scriptDir, '..');
    const result = verifyVersions({ rootDir, tag });
    if (!result.ok) {
      for (const err of result.errors) {
        console.error(`FAIL: ${err}`);
      }
      process.exit(1);
    }
    const sources = result.checked.map((c) => c.file).join(', ');
    console.log(`Version check passed: ${result.version} (${sources})`);
  } catch (err) {
    console.error(`FAIL: ${err.message}`);
    process.exit(2);
  }
}
