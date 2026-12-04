// Unit tests for writing a captured page into a PDF: the file has to be one
// that readers can open, and show every pixel as it was captured.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';

const context = vm.createContext({ Blob, CompressionStream, TextEncoder, Uint8Array, Math });
vm.runInContext(fs.readFileSync(new URL('../extension/pdf.js', import.meta.url), 'utf8'), context);
const { compressPixels, makePdf, pdfFileName, pdfPageHeights } = context;

/** A picture where every pixel is different from its neighbors, as RGBA. */
function picture(width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data.set([(i * 37) % 256, (i * 11 + 90) % 256, (i * 101) % 256, 255], i * 4);
  }
  return data;
}

function rowsOf(rgba, width) {
  return (top, rows) => rgba.subarray(top * width * 4, (top + rows) * width * 4);
}

/** Reads a PDF the way a reader does: from the cross-reference table at the end. */
async function readPdf(blob) {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const text = bytes.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'), 'it starts like a PDF');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  const lines = text.slice(start).split('\n');
  assert.equal(lines[0], 'xref', 'startxref points at the table');
  const size = Number(lines[1].split(' ')[1]);
  assert.equal(lines[2], '0000000000 65535 f ');
  const objects = new Map();
  for (let id = 1; id < size; id++) {
    assert.match(lines[2 + id], /^\d{10} 00000 n $/);
    const offset = Number(lines[2 + id].slice(0, 10));
    const prefix = `${id} 0 obj\n`;
    assert.equal(text.slice(offset, offset + prefix.length), prefix, `object ${id} is where the table says`);
    const from = offset + prefix.length;
    const streamAt = text.indexOf('\nstream\n', from);
    const endAt = text.indexOf('\nendobj\n', from);
    if (streamAt !== -1 && streamAt < endAt) {
      const dictionary = text.slice(from, streamAt);
      const length = Number(/\/Length (\d+)/.exec(dictionary)[1]);
      const dataAt = streamAt + '\nstream\n'.length;
      assert.equal(text.slice(dataAt + length, dataAt + length + 10), '\nendstream', `object ${id} is as long as it says`);
      objects.set(id, { dictionary, data: bytes.subarray(dataAt, dataAt + length) });
    } else {
      objects.set(id, { dictionary: text.slice(from, endAt) });
    }
  }
  const trailer = /trailer\n(<<.*>>)\nstartxref/.exec(text)[1];
  return { objects, trailer, size };
}

/** Undoes what PDF readers undo: zlib, then the "Up" filter on every row. */
function decodeImage(data, width, height) {
  const raw = zlib.inflateSync(data);
  const row = width * 3;
  assert.equal(raw.length, (row + 1) * height);
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (row + 1)], 2, 'every row uses the Up filter');
    for (let x = 0; x < row; x++) {
      const above = y ? pixels[(y - 1) * row + x] : 0;
      pixels[y * row + x] = (raw[y * (row + 1) + 1 + x] + above) & 255;
    }
  }
  return pixels;
}

function withoutAlpha(rgba) {
  return Uint8Array.from(rgba.filter((_, i) => i % 4 !== 3));
}

const pageBoxes = (pdf) => [...pdf.objects.values()]
  .map(({ dictionary }) => /\/Type \/Page .*\/MediaBox \[([^\]]+)\]/.exec(dictionary)?.[1])
  .filter(Boolean)
  .map((box) => box.split(' ').map(Number));

test('keeps every pixel, across more rows than are read at a time', async () => {
  const [width, height] = [7, 300];
  const rgba = picture(width, height);
  const pdf = await readPdf(makePdf({ width, height, scale: 1 }, await compressPixels(width, height, rowsOf(rgba, width))));
  const image = pdf.objects.get(4);
  assert.match(image.dictionary, /\/Subtype \/Image/);
  assert.match(image.dictionary, new RegExp(`/Width ${width} /Height ${height} `));
  assert.match(image.dictionary, new RegExp(`/Predictor 12 /Colors 3 /BitsPerComponent 8 /Columns ${width} `));
  assert.deepEqual(decodeImage(image.data, width, height), withoutAlpha(rgba));
});

test('makes one page as large as the page was in CSS pixels, in points', async () => {
  const [width, height] = [2560, 1600]; // 1280 × 800 CSS px at device scale 2
  const pdf = await readPdf(makePdf({ width, height, scale: 2 }, new Blob(['x'])));
  assert.match(pdf.trailer, /\/Root 1 0 R/);
  assert.match(pdf.objects.get(1).dictionary, /\/Type \/Catalog \/Pages 2 0 R/);
  assert.match(pdf.objects.get(2).dictionary, /\/Count 1 >>/);
  assert.deepEqual(pageBoxes(pdf), [[0, 0, 960, 600]]);
  assert.equal(Buffer.from(pdf.objects.get(6).data).toString(), 'q 960 0 0 600 0 0 cm /Im0 Do Q');
});

test('cuts a page too long for PDF readers into equal pages that show it all, in order', async () => {
  const pdf = await readPdf(makePdf({ width: 100, height: 40_000, scale: 1 }, new Blob(['x']))); // 30,000 pt
  assert.match(pdf.objects.get(2).dictionary, /\/Kids \[5 0 R 7 0 R 9 0 R\] \/Count 3 >>/);
  assert.deepEqual(pageBoxes(pdf), [[0, 0, 75, 10_000], [0, 0, 75, 10_000], [0, 0, 75, 10_000]]);
  const placed = [6, 8, 10].map((id) => Buffer.from(pdf.objects.get(id).data).toString());
  assert.deepEqual(placed, [
    'q 75 0 0 30000 0 -20000 cm /Im0 Do Q', // the top of the image
    'q 75 0 0 30000 0 -10000 cm /Im0 Do Q',
    'q 75 0 0 30000 0 0 cm /Im0 Do Q', // its bottom
  ]);
});

test('uses as few pages as it can', () => {
  assert.deepEqual([...pdfPageHeights(14_400)], [14_400]);
  assert.equal(pdfPageHeights(14_401).length, 2);
  assert.ok(pdfPageHeights(50_000).every((height) => height <= 14_400));
  assert.equal(pdfPageHeights(50_000).length, 4);
});

test('carries the title of the page, in any language', async () => {
  const titled = await readPdf(makePdf({ width: 10, height: 10, scale: 1, title: 'Café 日本' }, new Blob(['x'])));
  assert.match(titled.objects.get(3).dictionary, /\/Title <FEFF00430061006600E9002065E5672C> \/Producer \(Clip\)/);
  assert.match(titled.trailer, /\/Info 3 0 R/);
  const untitled = await readPdf(makePdf({ width: 10, height: 10, scale: 1, title: '' }, new Blob(['x'])));
  assert.doesNotMatch(untitled.objects.get(3).dictionary, /Title/);
});

test('names the file after the page and the time, with nothing a file system would refuse', () => {
  const at = new Date(2026, 11, 5, 3, 4, 5);
  const name = (title) => pdfFileName(title, at);
  assert.equal(name('Clip test page'), 'Clip test page 2026-12-05 03.04.05.pdf');
  assert.equal(name('Report: Q4 / 2026?'), 'Report Q4 2026 2026-12-05 03.04.05.pdf');
  assert.equal(name('a "b" <c> d\\e|f*g~h'), 'a b c d e f g h 2026-12-05 03.04.05.pdf');
  assert.equal(name('  ..hidden.  '), 'hidden 2026-12-05 03.04.05.pdf');
  assert.equal(name(`line\nbreak\ttab`), 'line break tab 2026-12-05 03.04.05.pdf');
  assert.equal(name(`${String.fromCharCode(0x202e)}fdp.exe`), 'fdp.exe 2026-12-05 03.04.05.pdf');
  assert.equal(name('日本語のページ'), '日本語のページ 2026-12-05 03.04.05.pdf');
  assert.equal(name(''), 'Clip 2026-12-05 03.04.05.pdf');
  assert.equal(name(undefined), 'Clip 2026-12-05 03.04.05.pdf');
  assert.equal(name('...'), 'Clip 2026-12-05 03.04.05.pdf');
  assert.equal(name('x'.repeat(200)), `${'x'.repeat(80)} 2026-12-05 03.04.05.pdf`);
});
