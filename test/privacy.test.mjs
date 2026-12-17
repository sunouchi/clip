// README・プライバシーポリシー・ストアのプライバシー欄の下書きが言っていることが、
// 拡張機能について本当であり続けるかを確かめる。どこでも同じ権限が書かれていること、
// そして、撮ったものを外へ送ったり残したりできるコードが無いこと。
//
// ファイルを読むだけのテスト。この権限で撮影が動くことは、capture.test.mjs が示す。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const manifest = JSON.parse(read('extension/manifest.json'));
const permissions = [...manifest.permissions].sort();

/** 見出しの下にある表の、1 列目にある権限の名前。 */
function permissionTable(text, heading) {
  const start = text.indexOf(`${heading}\n`);
  assert.ok(start >= 0, `見出し「${heading}」がある`);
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

test('README は、拡張機能が求める権限をすべて説明し、それ以外は書かない', () => {
  assert.deepEqual(permissionTable(read('README.md'), '## 権限とプライバシー'), permissions);
});

test('ストアの下書きは、拡張機能が求める権限をすべて理由づけ、それ以外は書かない', () => {
  const justified = [...read('docs/chrome-web-store.md').matchAll(/^### `([A-Za-z]+)`$/gm)].map(([, name]) => name).sort();
  assert.deepEqual(justified, permissions);
});

test('README とストアの下書きは、プライバシーポリシーを指している', () => {
  assert.ok(fs.existsSync(new URL('../PRIVACY.md', import.meta.url)));
  assert.match(read('README.md'), /\]\(PRIVACY\.md\)/);
  assert.match(read('docs/chrome-web-store.md'), /\]\(\.\.\/PRIVACY\.md\)/);
});

test('プライバシーポリシーは、保存する設定と、保存しないものを書いている', () => {
  const policy = read('PRIVACY.md');
  assert.match(policy, /chrome\.storage\.local/);
  assert.match(policy, /同期/);
  assert.match(policy, /ダウンロードフォルダ/);
  assert.match(policy, /通信を一切せず/);
});

test('拡張機能は、撮るように頼まれたタブのほかには、どのサイトへの権限も求めない', () => {
  for (const key of [
    'host_permissions', 'optional_host_permissions', 'optional_permissions',
    'content_scripts', 'externally_connectable', 'web_accessible_resources', 'content_security_policy',
  ]) {
    assert.equal(manifest[key], undefined, `manifest.json に ${key} が無い`);
  }
  for (const permission of ['unlimitedStorage', 'downloads', 'history', 'cookies', 'webRequest', 'tabs', 'debugger']) {
    assert.ok(!permissions.includes(permission), `manifest.json は ${permission} を求めない`);
  }
  assert.ok(permissions.includes('storage'), 'storage は、ボタンの撮り方などの設定のために求める');
});

test('拡張機能には、何かを送ったり、読み込んだりするコードが無く、保存するのはボタンの設定だけ', () => {
  const forbidden = [
    [/\bfetch\s*\(/, 'fetch()'],
    [/XMLHttpRequest/, 'XMLHttpRequest'],
    [/WebSocket/, 'WebSocket'],
    [/EventSource/, 'EventSource'],
    [/sendBeacon/, 'navigator.sendBeacon()'],
    [/RTCPeerConnection/, 'RTCPeerConnection'],
    [/chrome\.storage\.(?!local\b|onChanged\b)/, 'chrome.storage.local と onChanged 以外'],
    [/storage\.(sync|session|managed)/, 'chrome.storage の同期・セッション・管理'],
    [/localStorage|sessionStorage/, 'ウェブストレージ'],
    [/indexedDB/, 'IndexedDB'],
    [/caches\.open/, 'Cache API'],
    [/document\.cookie/, 'Cookie'],
    [/chrome\.downloads/, 'chrome.downloads'],
    [/https?:\/\//, 'ウェブのアドレス'],
    [/\beval\s*\(|new Function\s*\(/, '文字列から作るコード'],
    [/\bimport\s*\(/, '実行時に読み込むコード'],
  ];
  const files = fs.readdirSync(new URL('../extension/', import.meta.url)).filter((name) => /\.(js|html)$/.test(name));
  assert.ok(files.includes('background.js'), '拡張機能のコードが見つかった');
  for (const name of files) {
    const code = read(`extension/${name}`);
    for (const [pattern, what] of forbidden) {
      assert.doesNotMatch(code, pattern, `extension/${name} が ${what} を使っている`);
    }
    for (const [, script] of code.matchAll(/importScripts\(([^)]*)\)/g)) {
      assert.match(script, /^('[\w.-]+\.js',?\s*)+$/, `extension/${name} が読み込むのは、自分のファイルだけ`);
    }
  }
});

test('設定を保存するのは設定ページだけで、保存するのはボタンの撮り方と、撮る前に画像を読み込ませるかだけ', () => {
  for (const name of fs.readdirSync(new URL('../extension/', import.meta.url)).filter((file) => file.endsWith('.js'))) {
    const code = read(`extension/${name}`);
    for (const [, argument] of code.matchAll(/chrome\.storage\.local\.set\((.*)\);/g)) {
      assert.equal(name, 'options.js', `${name} は設定を保存しない`);
      assert.match(argument, /^(storedButton\(action\)|storedPreload\(preload\.checked\))$/,
        'ボタンの撮り方と、撮る前に画像を読み込ませるかだけを保存する');
    }
    for (const [, argument] of code.matchAll(/chrome\.storage\.local\.get\(([^)]*)\)/g)) {
      assert.match(argument, /^(BUTTON_KEY|PRELOAD_KEY)$/, 'ボタンの撮り方と、撮る前に画像を読み込ませるかだけを読む');
    }
  }
});
