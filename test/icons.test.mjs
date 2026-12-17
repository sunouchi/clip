// アイコンのファイルが、manifest.json の言うとおりにそろっているかを確かめる。
// あわせて、design/ の元の絵が、決まった案（2「はみ出すページ」）のままかを確かめる。
//
// ファイルを読むだけのテスト。PNG が SVG と同じ絵かは、npm run icons:check で確かめる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => fs.readFileSync(url(path), 'utf8');

const manifest = JSON.parse(read('extension/manifest.json'));
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG の幅と高さ。先頭の IHDR から読む。 */
function pngSize(path) {
  const bytes = fs.readFileSync(url(path));
  assert.ok(bytes.subarray(0, 8).equals(PNG_SIGNATURE), `${path} は PNG`);
  assert.equal(bytes.toString('latin1', 12, 16), 'IHDR', `${path} の最初のチャンクは IHDR`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** コメントと空白の違いを除いた、SVG の絵の部分。 */
const drawing = (path) => read(path).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();

test('manifest.json は、16・32・48・128 ピクセルのアイコンを指している', () => {
  assert.deepEqual(Object.keys(manifest.icons).sort((a, b) => a - b), ['16', '32', '48', '128']);
  assert.deepEqual(Object.keys(manifest.action.default_icon).sort((a, b) => a - b), ['16', '32']);
});

test('アイコンの PNG は、manifest.json に書いた大きさの正方形', () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, path] of Object.entries(icons)) {
      const file = `extension/${path}`;
      assert.ok(fs.existsSync(url(file)), `${file} がある`);
      assert.deepEqual(pngSize(file), { width: Number(size), height: Number(size) }, `${file} は ${size} × ${size}`);
    }
  }
});

test('元の絵は、128 ピクセル用と 16 ピクセル用の 2 つ', () => {
  assert.match(read('design/icon.svg'), /<svg [^>]*viewBox="0 0 128 128"/);
  assert.match(read('design/icon-small.svg'), /<svg [^>]*viewBox="0 0 16 16"/);
});

test('元の絵は、決まった案 2「はみ出すページ」と同じ', () => {
  assert.equal(drawing('design/icon.svg'), drawing('design/icon-options/2-overflow.svg'));
  assert.equal(drawing('design/icon-small.svg'), drawing('design/icon-options/2-overflow-small.svg'));
});
