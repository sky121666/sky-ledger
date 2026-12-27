import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyVersions } from './verify-version.mjs';

function makeFixture({
  version = '2.2.0',
  mygoVersion = '2.2.0',
  updateGo = 'var currentVersion = "2.2.0"\n',
  buildInfoGo = 'const defaultVersion = "2.2.0"\n',
  clientPkg = { name: 'sky-ledger', private: true },
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sky-version-test-'));
  fs.mkdirSync(path.join(dir, 'desktop'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'backend/internal/platform/buildinfo'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'client'), { recursive: true });
  if (version !== null) {
    fs.writeFileSync(path.join(dir, 'VERSION'), `${version}\n`, 'utf8');
  }
  if (mygoVersion !== null) {
    fs.writeFileSync(
      path.join(dir, 'desktop/mygo.json'),
      JSON.stringify({ name: 'sky账本', version: mygoVersion }, null, 2),
      'utf8',
    );
  }
  if (updateGo !== null) {
    fs.writeFileSync(path.join(dir, 'desktop/update.go'), `package main\n${updateGo}`, 'utf8');
  }
  if (buildInfoGo !== null) {
    fs.writeFileSync(path.join(dir, 'backend/internal/platform/buildinfo/buildinfo.go'), `package buildinfo\n${buildInfoGo}`, 'utf8');
  }
  if (clientPkg !== null) {
    fs.writeFileSync(path.join(dir, 'client/package.json'), JSON.stringify(clientPkg, null, 2), 'utf8');
  }
  return dir;
}

test('passes when VERSION, desktop/mygo.json, and desktop/update.go match without client version', (t) => {
  const dir = makeFixture();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const res = verifyVersions({ rootDir: dir });
  assert.equal(res.ok, true);
  assert.equal(res.version, '2.2.0');
  assert.deepEqual(res.errors, []);
});

test('passes when client/package.json version and git tag match VERSION', (t) => {
  const dir = makeFixture({ clientPkg: { name: 'sky-ledger', version: '2.2.0' } });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const res = verifyVersions({ rootDir: dir, tag: 'v2.2.0' });
  assert.equal(res.ok, true);
  assert.equal(res.checked.some((c) => c.file === 'client/package.json'), true);
  assert.equal(res.checked.some((c) => c.file === 'git-tag'), true);
});

test('fails on mismatched desktop/mygo.json, desktop/update.go, buildinfo.go, client/package.json, and tag', (t) => {
  const dir = makeFixture({
    version: '2.2.0',
    mygoVersion: '2.1.0',
    updateGo: 'const currentVersion = "2.0.0"\n',
    buildInfoGo: 'const defaultVersion = "2.1.0"\n',
    clientPkg: { name: 'sky-ledger', version: '2.1.9' },
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const res = verifyVersions({ rootDir: dir, tag: 'v2.3.0' });
  assert.equal(res.ok, false);
  assert.equal(res.errors.length, 5);
  assert.match(res.errors[0], /desktop\/mygo\.json/);
  assert.match(res.errors[1], /desktop\/update\.go/);
  assert.match(res.errors[2], /backend\/internal\/platform\/buildinfo\/buildinfo\.go/);
  assert.match(res.errors[3], /client\/package\.json/);
  assert.match(res.errors[4], /Git tag/);
});

test('fails on invalid semver in VERSION', (t) => {
  const dir = makeFixture({ version: 'not-a-version' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const res = verifyVersions({ rootDir: dir });
  assert.equal(res.ok, false);
  assert.match(res.errors[0], /Invalid semver/);
});
