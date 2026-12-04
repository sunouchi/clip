// Unit tests for the names of saved files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ URL });
vm.runInContext(fs.readFileSync(new URL('../extension/filename.js', import.meta.url), 'utf8'), context);
const { fileName } = context;

const AT = new Date(2026, 10, 25, 14, 30, 5); // local time, like the capture
const PAGE = 'https://example.com/some/page';

/** Written as code points, so that invisible characters stay visible here. */
const character = (codePoint) => String.fromCodePoint(codePoint);

test('names a file after the page title and the time it was captured', () => {
  assert.equal(fileName('Example Domain', PAGE, AT, 'image/png'), 'Example Domain 2026-11-25 14.30.05.png');
});

test('gives JPEG files the .jpg extension', () => {
  assert.equal(fileName('Example Domain', PAGE, AT, 'image/jpeg'), 'Example Domain 2026-11-25 14.30.05.jpg');
});

test('writes months, days and times with two digits', () => {
  const early = new Date(2027, 0, 2, 3, 4, 5);
  assert.equal(fileName('A', PAGE, early, 'image/png'), 'A 2027-01-02 03.04.05.png');
});

test('replaces characters that are not allowed in file names', () => {
  assert.equal(
    fileName('Q&A: what is a/b? <draft> "1" | 2 * 3 \\ 4', PAGE, AT, 'image/png'),
    'Q&A what is a b draft 1 2 3 4 2026-11-25 14.30.05.png',
  );
});

test('removes line breaks, tabs and invisible characters', () => {
  const rightToLeft = character(0x202e);
  const zeroWidthSpace = character(0x200b);
  const title = `  One\n\ttwo${rightToLeft}three${zeroWidthSpace} `;
  assert.equal(fileName(title, PAGE, AT, 'image/png'), 'One two three 2026-11-25 14.30.05.png');
});

test('keeps Japanese titles and emoji as they are', () => {
  const joiner = character(0x200d);
  const family = [0x1f468, 0x1f469, 0x1f467].map(character).join(joiner);
  assert.equal(fileName(`日本語のページ ${family}`, PAGE, AT, 'image/png'), `日本語のページ ${family} 2026-11-25 14.30.05.png`);
});

test('does not start a name with a dot or end the title with one', () => {
  assert.equal(fileName('...hidden...', PAGE, AT, 'image/png'), 'hidden 2026-11-25 14.30.05.png');
});

test('shortens long titles without cutting a character in half', () => {
  const smile = character(0x1f600);
  const name = fileName(smile.repeat(200), PAGE, AT, 'image/png');
  assert.equal(name, `${smile.repeat(80)} 2026-11-25 14.30.05.png`);
  assert.ok(name.isWellFormed());
});

test('uses the host name when the page has no title', () => {
  assert.equal(fileName('', PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
  assert.equal(fileName(undefined, PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
  assert.equal(fileName(' / : ', PAGE, AT, 'image/png'), 'example.com 2026-11-25 14.30.05.png');
});

test('falls back to "Clip" when there is neither a title nor a host', () => {
  assert.equal(fileName('', 'about:blank', AT, 'image/png'), 'Clip 2026-11-25 14.30.05.png');
  assert.equal(fileName('', undefined, AT, 'image/png'), 'Clip 2026-11-25 14.30.05.png');
});
