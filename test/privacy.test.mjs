// Checks that what the README, the privacy policy and the store's privacy
// fields say stays true of the extension: the same permissions everywhere,
// and no code that could send or keep what Clip captures.
//
// These read the files only. That a capture works with these permissions is
// shown by capture.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const manifest = JSON.parse(read('extension/manifest.json'));
const permissions = [...manifest.permissions].sort();

/** The part of a bilingual document before or after its Japanese heading. */
function halves(text) {
  const at = text.indexOf('\n## 日本語');
  assert.ok(at > 0, 'the document has a Japanese part');
  return { english: text.slice(0, at), japanese: text.slice(at) };
}

/** Permission names in the first column of the table under a heading. */
function permissionTable(text, heading) {
  const start = text.indexOf(`${heading}\n`);
  assert.ok(start >= 0, `there is a heading "${heading}"`);
  const rows = text.slice(start).split('\n').slice(1);
  const names = [];
  let inTable = false;
  for (const row of rows) {
    if (!row.startsWith('|')) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    const firstCell = row.split('|')[1];
    for (const [, name] of firstCell.matchAll(/`([A-Za-z]+)`/g)) names.push(name);
  }
  return names.sort();
}

test('the README explains every permission the extension asks for, and no other', () => {
  const { english, japanese } = halves(read('README.md'));
  assert.deepEqual(permissionTable(english, '## Permissions and privacy'), permissions);
  assert.deepEqual(permissionTable(japanese, '### 権限とプライバシー'), permissions);
});

test('the store draft justifies every permission the extension asks for, and no other', () => {
  const { english } = halves(read('docs/chrome-web-store.md'));
  const justified = [...english.matchAll(/^### `([A-Za-z]+)`$/gm)].map(([, name]) => name).sort();
  assert.deepEqual(justified, permissions);
});

test('the README and the store draft point to the privacy policy', () => {
  assert.ok(fs.existsSync(new URL('../PRIVACY.md', import.meta.url)));
  assert.match(read('README.md'), /\]\(PRIVACY\.md\)/);
  assert.match(read('docs/chrome-web-store.md'), /\]\(\.\.\/PRIVACY\.md\)/);
});

test('the extension asks for no access to sites beyond the tab it is asked to capture', () => {
  for (const key of [
    'host_permissions', 'optional_host_permissions', 'optional_permissions',
    'content_scripts', 'externally_connectable', 'web_accessible_resources', 'content_security_policy',
  ]) {
    assert.equal(manifest[key], undefined, `manifest.json has no ${key}`);
  }
  for (const permission of ['storage', 'unlimitedStorage', 'downloads', 'history', 'cookies', 'webRequest', 'tabs', 'debugger']) {
    assert.ok(!permissions.includes(permission), `manifest.json does not ask for ${permission}`);
  }
});

test('the extension has no code that sends, stores or loads anything', () => {
  const forbidden = [
    [/\bfetch\s*\(/, 'fetch()'],
    [/XMLHttpRequest/, 'XMLHttpRequest'],
    [/WebSocket/, 'WebSocket'],
    [/EventSource/, 'EventSource'],
    [/sendBeacon/, 'navigator.sendBeacon()'],
    [/RTCPeerConnection/, 'RTCPeerConnection'],
    [/chrome\.storage/, 'chrome.storage'],
    [/localStorage|sessionStorage/, 'web storage'],
    [/indexedDB/, 'IndexedDB'],
    [/caches\.open/, 'the Cache API'],
    [/document\.cookie/, 'cookies'],
    [/chrome\.downloads/, 'chrome.downloads'],
    [/https?:\/\//, 'a web address'],
    [/\beval\s*\(|new Function\s*\(/, 'code built from strings'],
    [/\bimport\s*\(/, 'code loaded at run time'],
  ];
  const files = fs.readdirSync(new URL('../extension/', import.meta.url)).filter((name) => /\.(js|html)$/.test(name));
  assert.ok(files.includes('background.js'), 'the extension\'s code was found');
  for (const name of files) {
    const code = read(`extension/${name}`);
    for (const [pattern, what] of forbidden) {
      assert.doesNotMatch(code, pattern, `extension/${name} uses ${what}`);
    }
    for (const [, script] of code.matchAll(/importScripts\(([^)]*)\)/g)) {
      assert.match(script, /^'[\w.-]+\.js'$/, `extension/${name} imports only its own files`);
    }
  }
});
