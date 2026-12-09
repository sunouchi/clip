// 保存するファイルの名前の単体テスト。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(new URL('../extension/filename.js', import.meta.url), 'utf8'), context);
const { fileName } = context;

const AT = new Date(2026, 10, 25, 14, 30, 5); // 撮影と同じ現地の時刻
const PAGE = 'https://example.com/some/page';

/** 見えない文字がここでも見えるように、コードポイントで書く。 */
const character = (codePoint) => String.fromCodePoint(codePoint);

test('ページのタイトルと撮った時刻をファイル名にする', () => {
  assert.equal(fileName('Example Domain', PAGE, AT, 'image/png'), 'Example Domain 2026-11-25 14.30.05.png');
});

test('JPEG のファイルには拡張子 .jpg を付ける', () => {
  assert.equal(fileName('Example Domain', PAGE, AT, 'image/jpeg'), 'Example Domain 2026-11-25 14.30.05.jpg');
});

test('月・日・時刻を 2 桁で書く', () => {
  const early = new Date(2027, 0, 2, 3, 4, 5);
  assert.equal(fileName('A', PAGE, early, 'image/png'), 'A 2027-01-02 03.04.05.png');
});

test('ファイル名に使えない文字を置き換える', () => {
  assert.equal(
    fileName('Q&A: what is a/b? <draft> "1" | 2 * 3 \\ 4', PAGE, AT, 'image/png'),
    'Q&A what is a b draft 1 2 3 4 2026-11-25 14.30.05.png',
  );
});

test('改行・タブ・見えない文字を取り除く', () => {
  const rightToLeft = character(0x202e);
  const zeroWidthSpace = character(0x200b);
  const title = `  One\n\ttwo${rightToLeft}three${zeroWidthSpace} `;
  assert.equal(fileName(title, PAGE, AT, 'image/png'), 'One two three 2026-11-25 14.30.05.png');
});

test('日本語のタイトルと絵文字はそのまま残す', () => {
  const joiner = character(0x200d);
  const family = [0x1f468, 0x1f469, 0x1f467].map(character).join(joiner);
  assert.equal(fileName(`日本語のページ ${family}`, PAGE, AT, 'image/png'), `日本語のページ ${family} 2026-11-25 14.30.05.png`);
});

test('名前をドットで始めず、タイトルをドットで終えない', () => {
  assert.equal(fileName('...hidden...', PAGE, AT, 'image/png'), 'hidden 2026-11-25 14.30.05.png');
});

test('長いタイトルは、文字を途中で切らずに縮める', () => {
  const smile = character(0x1f600);
  const name = fileName(smile.repeat(200), PAGE, AT, 'image/png');
  assert.equal(name, `${smile.repeat(80)} 2026-11-25 14.30.05.png`);
  assert.ok(name.isWellFormed());
});

test('タイトルが無いページではホスト名を使う', () => {
  assert.equal(fileName('', PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
  assert.equal(fileName(undefined, PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
  assert.equal(fileName(' / : ', PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
});

test('タイトルもホストも無いときは「Clip」にする', () => {
  assert.equal(fileName('', 'about:blank', AT, 'image/png'), 'Clip 2026-11-25 14.30.05.png');
  assert.equal(fileName('', undefined, AT, 'image/png'), 'Clip 2026-11-25 14.30.05.png');
});
