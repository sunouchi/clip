// エンドツーエンドのテスト。本物の Chromium に拡張を読み込み、作り物の
// ページでツールバーのボタンを押し、クリップボードから画像を読み戻して、
// そのピクセルを調べる。
//
// 拡張は、配るときの形のまま動かす。ボタンは DevTools protocol
// （Extensions.triggerAction）で押す。これは本物のクリックと同じように
// activeTab を与えるので、このテストは、権限が足りていることの証明にもなる。
//
// 画像の大きさを調べるだけでは足りない。実際に見てきた失敗（最初の画面が
// 画像の下までくり返される、ヘッダーが途中に描かれる、拡大したページが
// 切れる）は、どれも大きさだけは正しい画像になる。

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  BAR_COLOR, CARD_COLOR, FOOTER_COLOR, HEADER_COLOR, PICTURE_COLOR, REVEAL_COLOR, SECTION_COLORS, STICKY_COLOR,
  barsPage, growingPage, lazyImagesPage, pictureSvg, rulerPage, sectionsPage, trickyPage,
} from './pages.mjs';

const EXTENSION = fileURLToPath(new URL('../extension', import.meta.url));
const ORIGIN = 'https://clip.test'; // 名前解決はしない。どの通信も、下で答えを返す
const DEVICE_SCALE = Number(process.env.CLIP_TEST_DEVICE_SCALE ?? 2); // 2 は Retina、1 はふつうのディスプレイ
const TIMEOUT = { timeout: 90_000 };
const TOAST = '[data-clip-toast]';

let context;
let worker;
let browserSession;
let videoTrouble = []; // 動画なしで先へ進んだときに、拡張が言ったこと
let profileDir;

before(async () => {
  profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-test-'));
  context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium', // headless モードの完全なブラウザ。拡張にはこれが要る
    headless: true,
    viewport: null, // 本物の窓の大きさを使う。Playwright 自前のエミュレーションは邪魔になる
    args: [
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      `--force-device-scale-factor=${DEVICE_SCALE}`,
      '--window-size=1280,801', // 中の高さは 714 px。動画に必要な偶数にしてある
      '--enable-unsafe-extension-debugging', // Extensions.triggerAction のため
    ],
  });
  await context.route('**://clip.test/**', async (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    if (url.pathname === '/picture.svg') {
      // 遅れて読み込む画像。指定の時間だけ遅らせて返す。
      await new Promise((resolve) => setTimeout(resolve, Number(query.get('delay') ?? 0)));
      return route.fulfill({
        headers: { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' },
        body: pictureSvg(),
      }).catch(() => {}); // 待っている間にページが閉じられたとき
    }
    let body = sectionsPage(Number(query.get('sections') ?? 3));
    if (query.has('lazy')) {
      body = lazyImagesPage({
        how: query.get('lazy'), delay: Number(query.get('delay') ?? 0), token: query.get('token') ?? '',
        sized: query.get('sized') !== '0',
      });
    }
    if (query.has('ruler')) body = rulerPage(Number(query.get('ruler')));
    if (query.has('bars')) body = barsPage(Number(query.get('bars')));
    if (query.has('tricky')) body = trickyPage(Number(query.get('footer') ?? 200));
    if (query.has('growing')) body = growingPage(Number(query.get('growing')));
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    if (query.has('csp')) headers['content-security-policy'] = "default-src 'none'; style-src 'sha256-x'; require-trusted-types-for 'script'";
    return route.fulfill({ headers, body });
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  browserSession = await context.browser().newBrowserCDPSession();
  worker.on('console', (message) => {
    if (message.text().includes('without video')) videoTrouble.push(message.text());
  });
  // 利用者に届くまでの結果を、すべて控えておく。
  await worker.evaluate(() => {
    const original = globalThis.report;
    globalThis.report = async (tab, outcome) => {
      await original(tab, outcome);
      globalThis.testOutcome = {
        ...outcome,
        badge: await chrome.action.getBadgeText({ tabId: tab.id }).catch(() => ''),
        tooltip: await chrome.action.getTitle({ tabId: tab.id }).catch(() => ''),
      };
    };
  });
});

after(async () => {
  await context?.close();
  if (profileDir) fs.rmSync(profileDir, { recursive: true, force: true });
});

// ----------------------------------------------------------------- 補助

/** ページを開き、拡大率とスクロール位置を決めて、Chrome が最前面に出すまで待つ。 */
async function openPage(url, { zoom = 1, scrollY = 0 } = {}) {
  const page = await context.newPage();
  await page.goto(url).catch(() => {}); // chrome:// のページは goto が失敗するが、読み込みは進む
  await page.bringToFront();
  await waitUntil(() => worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.status === 'complete' && tab.id;
  }));
  // 拡大率はオリジンごとに覚えられるので、必ず設定する。
  await worker.evaluate(async (factor) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.tabs.setZoom(tab.id, factor);
  }, zoom).catch(() => {});
  await waitUntilStill(page); // スナップするページは、勝手に動き出す
  if (scrollY) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), scrollY);
    await waitUntilStill(page);
  }
  return page;
}

/** ページの大きさもスクロール位置も（スナップも）しばらく変わらなくなるまで待つ。 */
async function waitUntilStill(page) {
  let previous = '';
  for (let i = 0, still = 0; i < 60 && still < 3; i++) {
    const now = await page.evaluate(() => [innerWidth, innerHeight, scrollY].join()).catch(() => '');
    still = now === previous ? still + 1 : 0;
    previous = now;
    await page.waitForTimeout(100);
  }
}

async function waitUntil(check, timeoutMs = 10_000) {
  const startedAt = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - startedAt > timeoutMs) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** ページのツールバーのボタンを押す。撮影が終わるのは待たない。 */
async function press(page) {
  const id = new URL(worker.url()).host;
  const { targetInfos } = await browserSession.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const target = targetInfos.find(({ url }) => url === page.url());
  assert.ok(target, `no tab for ${page.url()}`);
  await worker.evaluate(() => { globalThis.testOutcome = null; });
  // 前に出たばかりのタブは、押されたのを無視することがある。
  for (let i = 0; i < 5; i++) {
    await browserSession.send('Extensions.triggerAction', { id, targetId: target.targetId });
    const started = await waitUntil(() => worker.evaluate(() => busy || globalThis.testOutcome), 600).catch(() => false);
    if (started) return;
  }
  throw new Error('the press was ignored');
}

const outcome = () => waitUntil(() => worker.evaluate(() => globalThis.testOutcome), 80_000);

/** ツールバーのボタンを押して、撮影の結果を返す。 */
async function capture(page) {
  await press(page);
  return outcome();
}

/** 「見えている範囲を撮る」ショートカットを動かす。先にボタンを押すこと。本物の押下だけが activeTab を与える。 */
async function captureVisible() {
  await waitUntil(() => worker.evaluate(() => !busy));
  await worker.evaluate(async () => {
    globalThis.testOutcome = null;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    chrome.commands.onCommand.dispatch('capture-visible', tab);
  });
  return outcome();
}

/**
 * 'save-full-png' のようなファイルに保存するコマンドを動かし、結果と、
 * ファイルの名前と中身を返す。先にボタンを押すこと。本物の押下だけが activeTab を与える。
 */
async function save(page, command) {
  await waitUntil(() => worker.evaluate(() => !busy));
  const download = page.waitForEvent('download', { timeout: 80_000 });
  download.catch(() => {}); // どのテストもダウンロードを待つとは限らない
  await worker.evaluate(async (command) => {
    globalThis.testOutcome = null;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    chrome.commands.onCommand.dispatch(command, tab);
  }, command);
  const result = await outcome();
  if (!result.ok) return { result };
  const file = await download;
  return { result, name: file.suggestedFilename(), bytes: fs.readFileSync(await file.path()) };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const startsWith = (bytes, signature) => signature.every((byte, i) => bytes[i] === byte);

/** 撮影が Chrome の制限を待ってよい時間。Infinity なら正確な画面だけ、0 ならできるだけ少なく。 */
function setExactMs(ms) {
  return worker.evaluate((ms) => { limits.exactMs = ms; }, ms);
}

/** 撮影の前に節のページがどう見えるか。ページの中で測る。 */
function measureSectionsPage(page) {
  return page.evaluate(() => ({
    cssWidth: document.documentElement.clientWidth,
    cssHeight: document.documentElement.scrollHeight,
    scrollY: Math.round(window.scrollY),
    sectionCenters: [...document.querySelectorAll('section')].map((section) =>
      Math.round(section.getBoundingClientRect().top + window.scrollY + section.offsetHeight / 2)),
  }));
}

/** クリップボードの PNG を読んで、中身を報告する。ページの中で動く。 */
function inspectClipboardImage(page, expected) {
  return inspectImage(page, expected, null);
}

/** 保存した画像のファイルを読んで、中身を報告する。ページの中で動く。 */
function inspectImageFile(page, expected, bytes) {
  return inspectImage(page, expected, bytes.toString('base64'));
}

function inspectImage(page, expected, file) {
  return page.evaluate(async ({ expected, file }) => {
    let blob;
    let types = [];
    if (file) {
      blob = new Blob([Uint8Array.fromBase64(file)]);
    } else {
      const [item] = await navigator.clipboard.read();
      types = item.types;
      blob = await item.getType('image/png');
    }
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const colorAt = (x, y) => {
      const [r, g, b] = context.getImageData(x, y, 1, 1).data;
      return '#' + [r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('');
    };
    const scale = bitmap.width / expected.cssWidth; // CSS ピクセル 1 つあたりの画像ピクセル数

    // 左の縁を下へたどり、同じ色の連なりがどこで始まりどこで終わるかを控える。
    const column = context.getImageData(Math.round(4 * scale), 0, 1, bitmap.height).data;
    const runs = [];
    for (let y = 0; y < bitmap.height; y++) {
      const color = '#' + [0, 1, 2].map((i) => column[y * 4 + i].toString(16).padStart(2, '0')).join('');
      const last = runs.at(-1);
      if (last?.color === color) last.end = y + 1;
      else runs.push({ color, start: y, end: y + 1 });
    }
    return {
      types,
      width: bitmap.width,
      height: bitmap.height,
      scale,
      runs: runs.map(({ color, start, end }) =>
        ({ color, top: Math.round(start / scale), height: Math.round((end - start) / scale) })),
      topRightColor: colorAt(bitmap.width - Math.round(60 * scale), Math.round(30 * scale)),
      bottomColor: colorAt(Math.round(20 * scale), bitmap.height - Math.round(10 * scale)),
      sectionColors: (expected.sectionCenters ?? []).map((y) => colorAt(Math.round(20 * scale), Math.round(y * scale))),
    };
  }, { expected, file });
}

/** 画像の左の縁で、ある色が現れる場所。 */
function placesOf(image, color, tolerance = 0) {
  return image.runs.filter((run) => difference(run.color, color) <= tolerance);
}

/** '#102030' のような 2 つの色の、どのチャンネルでも最大の差。 */
function difference(a, b) {
  const channels = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const other = channels(b);
  return Math.max(...channels(a).map((value, i) => Math.abs(value - other[i])));
}

/** 節のページを撮り、画像がページ全体を正しく写していることを確かめる。 */
async function assertSectionsPageCaptured(page, { readIn = page, tolerance = 0 } = {}) {
  const expected = await measureSectionsPage(page);
  const result = await capture(page);
  assert.equal(result.ok, true, `capture failed: ${result.reason}`);
  assert.equal(result.complete, true, 'the whole page was captured');
  const scrollY = await page.evaluate(() => Math.round(window.scrollY));
  if (readIn !== page) await readIn.bringToFront();
  const image = await inspectClipboardImage(readIn, expected);

  assert.deepEqual(image.types, ['image/png']);
  assert.deepEqual(placesOf(image, HEADER_COLOR).map(({ top }) => top), [0], 'the fixed header appears once, at the top');
  assert.equal(image.topRightColor, HEADER_COLOR, 'the toast of an earlier capture is not in the image');
  assert.equal(image.bottomColor, FOOTER_COLOR, 'the image ends with the footer');
  const wrong = expected.sectionCenters
    .map((_, i) => ({ section: i, is: image.sectionColors[i], shouldBe: SECTION_COLORS[i % SECTION_COLORS.length] }))
    .filter(({ is, shouldBe }) => difference(is, shouldBe) > tolerance);
  assert.deepEqual(wrong, [], 'every section is where it should be');
  assert.equal(image.width, result.width);
  assert.equal(image.height, result.height);
  assert.ok(Math.abs(image.height / image.scale - expected.cssHeight) <= 1,
    `the image is as tall as the page (${image.height / image.scale} for ${expected.cssHeight})`);
  assert.equal(scrollY, expected.scrollY, 'the scroll position is restored');
  return { result, image };
}

/** 逆らってくるページのうち、撮影で変わりうるものすべて。 */
function trickyState(page) {
  return page.evaluate((toast) => {
    const copy = document.documentElement.cloneNode(true);
    copy.querySelectorAll(toast).forEach((element) => element.remove());
    copy.querySelector('.reveal').classList.remove('seen'); // 通り過ぎるようにスクロールすると、これが付く
    return { html: copy.outerHTML, scrollY: Math.round(window.scrollY) };
  }, TOAST);
}

function measureTrickyPage(page) {
  return page.evaluate(() => {
    const top = (selector) => Math.round(document.querySelector(selector).getBoundingClientRect().top + scrollY);
    return { cssWidth: document.documentElement.clientWidth, cssHeight: document.documentElement.scrollHeight,
      reveal: top('.reveal'), box: top('.box'), footer: top('footer') };
  });
}

async function assertNothingLeftBehind(page) {
  assert.equal(await page.locator('[data-clip-mark]').count(), 0, 'the mark is gone');
  assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false, 'the tab is no longer filmed');
}

/** 棒のページを、クリップボードから 1 行ずつ読み戻す。 */
function readBars(page) {
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    const { width, height } = bitmap;
    const scale = width / document.documentElement.clientWidth;
    const cell = width / 20;
    // 棒ごとの真ん中。印が描かれる位置では、列をもっと増やす。
    const columns = Array.from({ length: 20 }, (_, i) => Math.round((i + 0.5) * cell));
    const extra = [];
    for (let x = 30; x < 116; x += 4) {
      const at = Math.round(x * scale);
      const bar = Math.floor(at / cell);
      if (bar < 2 && Math.abs(at - cell) > 4 && Math.abs(at - 2 * cell) > 4) extra.push([at, bar === 0 ? 255 : 0]);
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const unreadable = [];
    const jumps = [];
    let previous = -1, run = 0, shortest = Infinity, tallest = 0, first = null;
    const STRIP = 2000;
    for (let top = 0; top < height; top += STRIP) {
      const rows = Math.min(STRIP, height - top);
      const { data } = context.getImageData(0, top, width, rows);
      for (let r = 0; r < rows; r++) {
        const at = (x) => data[(r * width + x) * 4];
        const bits = columns.map((x) => (at(x) > 240 ? 1 : at(x) < 15 ? 0 : NaN));
        const ok = bits[0] === 1 && bits[1] === 0 && bits[18] === 0 && bits[19] === 1 && !bits.some(Number.isNaN)
          && extra.every(([x, value]) => Math.abs(at(x) - value) < 15);
        if (!ok) { if (unreadable.length < 5) unreadable.push(top + r); continue; }
        const band = bits.slice(2, 18).reduce((sum, bit) => sum * 2 + bit, 0);
        first ??= band;
        if (band !== previous) {
          if (previous >= 0) {
            shortest = Math.min(shortest, run);
            tallest = Math.max(tallest, run);
            if (band !== previous + 1) jumps.push({ row: top + r, from: previous, to: band });
          }
          run = 0;
        }
        run++;
        previous = band;
      }
    }
    return { first, last: previous, unreadable, jumps: jumps.slice(0, 5), shortest, tallest };
  });
}

/** ものさしのページを撮り、行が抜けても重なっても入れ替わってもいないことを確かめる。 */
async function assertRulerCaptured(rows, zoom) {
  const page = await openPage(`${ORIGIN}/?ruler=${rows}`, { zoom });
  try {
    const result = await capture(page);
    assert.equal(result.ok, true, `capture failed: ${result.reason}`);
    const read = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const bitmap = await createImageBitmap(await item.getType('image/png'));
      const canvas = new OffscreenCanvas(1, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, Math.floor(bitmap.width / 2), 0, 1, bitmap.height, 0, 0, 1, bitmap.height);
      const data = context.getImageData(0, 0, 1, bitmap.height).data;
      const jumps = [];
      let previous = -1, backwards = 0, run = 0, shortestRun = Infinity, longestRun = 0;
      for (let y = 0; y < bitmap.height; y++) {
        const row = data[y * 4] + data[y * 4 + 1] * 256;
        if (row < previous) backwards++;
        if (row > previous + 1) jumps.push({ imageY: y, from: previous, to: row });
        if (row !== previous) {
          if (previous >= 0) { shortestRun = Math.min(shortestRun, run); longestRun = Math.max(longestRun, run); }
          run = 0;
        }
        run++;
        previous = row;
      }
      return { height: bitmap.height, first: data[0] + data[1] * 256, last: previous,
        backwards, jumps: jumps.slice(0, 5), shortestRun, longestRun };
    });

    assert.equal(read.height, result.height);
    assert.equal(read.first, 0, 'the image starts at the first row');
    assert.deepEqual(read.jumps, [], 'no rows are skipped, not even at the seams between screens');
    assert.equal(read.backwards, 0, 'no rows are repeated out of order');
    assert.ok(read.longestRun - read.shortestRun <= 1,
      `no row is duplicated at a seam (${read.shortestRun} to ${read.longestRun} px per row)`);
    // ページが 1 ピクセルに満たない端数で終わるときは、最後の行が切れてもよい。
    // ただし、ページより先のもの（行 65535 と読める）が写ってはいけない。
    assert.ok(read.last === rows - 1 || read.last === rows - 2, `the image ends at the last row (got ${read.last})`);
    return result;
  } finally {
    await page.close();
  }
}

// ------------------------------------------------------------------ テスト

describe(`正確な撮影 (device scale ${DEVICE_SCALE})`, () => {
  before(() => setExactMs(Infinity));
  after(() => setExactMs(2500));

  test('短いページを撮る', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    await assertSectionsPageCaptured(page);
    await page.close();
  });

  test('知らせがまだ出ている間に何度続けて撮っても、正しく撮れる', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    for (let i = 0; i < 3; i++) await assertSectionsPageCaptured(page);
    await page.close();
  });

  test('長いページを撮る', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=15`); // CSS ピクセルで約 12,800
    const { result } = await assertSectionsPageCaptured(page);
    assert.ok(result.screens > 10);
    assert.equal(result.filmed, 0);
    await page.close();
  });

  test('ページがスクロールされていても、上から撮り始め、スクロール位置を保つ', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=6`, { scrollY: 2000 });
    await assertSectionsPageCaptured(page);
    await page.close();
  });

  for (const zoom of [1.25, 0.8]) {
    test(`拡大率 ${zoom * 100}% で、ページ全体を撮る`, TIMEOUT, async () => {
      const page = await openPage(`${ORIGIN}/?sections=6`, { zoom });
      await assertSectionsPageCaptured(page);
      await page.close();
    });
  }

  // 1 行が画像の 1 ピクセルに満たないと、ものさしは行を見分けられない。
  // だから、1 行が 1 ピクセル以上の高さに保たれる拡大率だけを使う。
  for (const zoom of [1, 1.1, 1.25, 2 / 3].filter((factor) => factor * DEVICE_SCALE >= 1)) {
    test(`拡大率 ${Math.round(zoom * 100)}% で、行を失ったりくり返したりせずに画面をつなぐ`, TIMEOUT, async () => {
      const result = await assertRulerCaptured(6_000, zoom);
      assert.ok(result.screens > 3, 'the ruler needed several screens');
    });
  }

  test('HTTPS で配信されていないページを撮る', TIMEOUT, async () => {
    const reader = await openPage(`${ORIGIN}/?sections=1`); // 安全なページだけがクリップボードを読める
    const page = await openPage('http://clip.test/?sections=3');
    await assertSectionsPageCaptured(page, { readIn: reader });
    await page.close();
    await reader.close();
  });

  test('厳しい content security policy のあるページを撮る', TIMEOUT, async () => {
    const reader = await openPage(`${ORIGIN}/?sections=1`);
    const page = await openPage(`${ORIGIN}/?sections=3&csp`);
    const result = await capture(page);
    assert.equal(result.ok, true, result.reason);
    assert.equal(await page.locator(TOAST).count(), 1, 'the toast shows');
    await page.close();
    await reader.close();
  });

  test('高すぎる画像は、壊れたものを作らずに、そのことを知らせる', TIMEOUT, async () => {
    const sections = Math.ceil(70_000 / DEVICE_SCALE / 800); // 65,535 px の上限をわずかに超える
    const page = await openPage(`${ORIGIN}/?sections=${sections}`);
    const result = await capture(page);
    assert.equal(result.ok, false);
    assert.match(result.reason, /too long to fit in one image/);
    await page.close();
  });
});

describe(`動画からの取り込み (device scale ${DEVICE_SCALE})`, () => {
  // 動画から取った画面は、同じものを同じ場所に写すが、色は数段ずれることが
  // ある（Linux の動画エンコーダーは最大 4 ずれる）。節の色でいちばん近い
  // 2 つは 11 離れているので、節を取り違えても 7 以上はずれる。だから 6 で
  // 見分けられる。これを 6 より上げてはいけない。
  const CLOSE = 6;

  test('短いページは、正確なまま残す', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    const { result } = await assertSectionsPageCaptured(page);
    assert.equal(result.filmed, 0);
    await page.close();
  });

  test('長いページでは、待てない画面を動画から取り、ページは乱さない', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=15`); // CSS ピクセルで約 12,800
    await page.evaluate(() => {
      globalThis.resizes = 0;
      addEventListener('resize', () => globalThis.resizes++);
    });
    const { result } = await assertSectionsPageCaptured(page, { tolerance: CLOSE });
    assert.ok(result.filmed > 5, `${result.filmed} of ${result.screens} screens were filmed. ${videoTrouble.at(-1) ?? ''}`);
    assert.ok(result.filmed < result.screens - 3, 'screens that did not have to wait are exact');
    assert.ok(result.totalMs < (result.screens / 2) * 1000 * 0.6, `it took ${Math.round(result.totalMs)} ms`);
    assert.equal(await page.evaluate(() => globalThis.resizes), 0, 'the page was not resized');
    await assertNothingLeftBehind(page);
    await page.close();
  });

  test('求めたコマが、何度やっても必ず取れる', TIMEOUT, async () => {
    // 止まったままのページでは、たいていの撮影でコマが来なくなっていた。
    videoTrouble = [];
    for (let i = 0; i < 5; i++) {
      const page = await openPage(`${ORIGIN}/?sections=15`);
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.ok(result.filmed > 5, `${result.filmed} of ${result.screens} screens were filmed. ${videoTrouble.at(-1) ?? ''}`);
      await page.close();
    }
    assert.deepEqual(videoTrouble, []);
  });

  test('奇数の大きさの窓は動画から取らない。拡縮されてしまうから', TIMEOUT, async () => {
    const states = await worker.evaluate(async () => {
      const wanted = [[1281, 714], [1280, 713]].map(([width, height]) => {
        const video = new Video({ id: -1 });
        video.open({ width, height });
        return video.isWanted;
      });
      return wanted;
    });
    assert.deepEqual(states, [false, false]);
  });

  for (const zoom of [1, 1.1, 1.25, 2 / 3]) {
    test(`拡大率 ${Math.round(zoom * 100)}% で、行を失ったりくり返したりせずに、動画から取った画面をつなぐ`, TIMEOUT, async () => {
      await setExactMs(0);
      const bands = 3000;
      const page = await openPage(`${ORIGIN}/?bars=${bands}`, { zoom });
      const result = await capture(page);
      await setExactMs(2500);
      assert.equal(result.ok, true, result.reason);
      assert.ok(result.filmed > 3, `${result.filmed} of ${result.screens} screens were filmed. ${videoTrouble.at(-1) ?? ''}`);
      const read = await readBars(page);
      assert.deepEqual(read.unreadable, [], 'every row reads as a band, so the mark is nowhere in the image');
      assert.equal(read.first, 0);
      assert.ok(read.last === bands - 1 || read.last === bands - 2, `the image ends at the last band (got ${read.last})`);
      assert.deepEqual(read.jumps, [], 'the bands are in order');
      assert.ok(read.tallest - read.shortest <= 1, `no seam (bands are ${read.shortest} to ${read.tallest} px tall)`);
      await page.close();
    });
  }

  test('動画が使えないときは、全部の画面を正確に撮る', TIMEOUT, async () => {
    await worker.evaluate(() => {
      globalThis.originalStart = chrome.tabCapture.getMediaStreamId;
      chrome.tabCapture.getMediaStreamId = async () => { throw new Error('not today'); };
    });
    const page = await openPage(`${ORIGIN}/?sections=8`);
    const { result } = await assertSectionsPageCaptured(page);
    await worker.evaluate(() => { chrome.tabCapture.getMediaStreamId = globalThis.originalStart; });
    assert.equal(result.filmed, 0);
    await assertNothingLeftBehind(page);
    await page.close();
  });

  test('動画が来なくなっても、正確に撮って先へ進む', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=8`);
    await press(page);
    await waitUntil(() => worker.evaluate(() => chrome.offscreen.hasDocument()));
    await page.waitForTimeout(900);
    await worker.evaluate(() => chrome.offscreen.closeDocument());
    const expected = await measureSectionsPage(page);
    const result = await outcome();
    assert.equal(result.ok, true, result.reason);
    const image = await inspectClipboardImage(page, expected);
    assert.equal(image.bottomColor, FOOTER_COLOR);
    assert.ok(Math.abs(image.height / image.scale - expected.cssHeight) <= 1);
    await assertNothingLeftBehind(page);
    await page.close();
  });

  test('撮影が取り消されたら、動画から取るのをやめる', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=30`);
    await press(page);
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    const result = await outcome();
    assert.match(result.reason, /Canceled/);
    await assertNothingLeftBehind(page);
    await page.close();
  });

  test('最後の画面が動画から取った画面と重なるところでも、下のバーを欠けずに残す', TIMEOUT, async () => {
    await setExactMs(0);
    // ページが最後の画面の 20 px 目で終わるようにする。すると、50 px のバーの
    // ほとんどは、1 つ前の画面にもある行の中に入る。
    let page = await openPage(`${ORIGIN}/?tricky`);
    const footer = await page.evaluate(() => {
      const step = innerHeight - Math.ceil(6 / devicePixelRatio) - 2;
      const withoutFooter = document.documentElement.scrollHeight - 200;
      return Math.ceil((withoutFooter + 100) / step) * step + 20 - withoutFooter;
    });
    await page.close();
    // 最初と最後以外の画面を、すべて動画から取らせる。（やり直しは続けて
    // 来る。それは最後の画面のためのものだ。）
    await worker.evaluate(() => {
      globalThis.originalTry = tryCaptureScreen;
      let calls = 0;
      let last = 0;
      globalThis.tryCaptureScreen = async (tab) => {
        const isRetry = performance.now() - last < 45;
        last = performance.now();
        return calls++ === 0 || isRetry ? globalThis.originalTry(tab) : null;
      };
    });
    page = await openPage(`${ORIGIN}/?tricky&footer=${footer}`);
    const expected = await measureTrickyPage(page);
    const result = await capture(page);
    await worker.evaluate(() => { globalThis.tryCaptureScreen = globalThis.originalTry; });
    await setExactMs(2500);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.filmed, result.screens - 2);
    const image = await inspectClipboardImage(page, expected);
    assert.deepEqual(placesOf(image, BAR_COLOR), [{ color: BAR_COLOR, top: expected.cssHeight - 50, height: 50 }]);
    await page.close();
  });

  test('逆らってくるページで、貼りついたものを 1 回だけ写し、跡を残さない', TIMEOUT, async () => {
    await setExactMs(0);
    const page = await openPage(`${ORIGIN}/?tricky`, { scrollY: 800 });
    const before = await trickyState(page);
    const expected = await measureTrickyPage(page);
    const result = await capture(page);
    await setExactMs(2500);
    assert.equal(result.ok, true, result.reason);
    assert.ok(result.filmed > 0, 'some of it was filmed');
    const image = await inspectClipboardImage(page, expected);
    const near = (color, top, height) => {
      const places = placesOf(image, color, CLOSE).filter((place) => place.height > 2); // ぼやけた縁は除く
      assert.equal(places.length, 1, `${color} appears once (${JSON.stringify(places)})`);
      assert.ok(Math.abs(places[0].top - top) <= 2 && Math.abs(places[0].height - height) <= 3,
        `${color} at ${JSON.stringify(places[0])}, not ${top} (${height})`);
    };
    near(HEADER_COLOR, 0, 60);
    near(STICKY_COLOR, 60, 40);
    near(BAR_COLOR, expected.cssHeight - 50, 50);
    near(REVEAL_COLOR, expected.reveal, 300);
    near(CARD_COLOR, expected.box + 50, 100);
    await waitUntilStill(page);
    assert.deepEqual(await trickyState(page), before, 'the page is as it was');
    await assertNothingLeftBehind(page);
    await page.close();
  });
});

describe('逆らってくるページ', () => {
  before(() => setExactMs(Infinity));
  after(() => setExactMs(2500));

  test('貼りついたものを 1 回だけ写し、内容が現れるのを待ち、跡を残さない', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?tricky`, { scrollY: 800 }); // 2 つ目の節がスナップする位置
    const before = await trickyState(page);
    const expected = await measureTrickyPage(page);

    const result = await capture(page);
    assert.equal(result.ok, true, result.reason);
    const image = await inspectClipboardImage(page, expected);
    assert.deepEqual(placesOf(image, HEADER_COLOR), [{ color: HEADER_COLOR, top: 0, height: 60 }], 'header');
    assert.deepEqual(placesOf(image, STICKY_COLOR), [{ color: STICKY_COLOR, top: 60, height: 40 }], 'sticky menu');
    assert.deepEqual(placesOf(image, BAR_COLOR),
      [{ color: BAR_COLOR, top: expected.cssHeight - 50, height: 50 }], 'bottom bar');
    assert.deepEqual(placesOf(image, REVEAL_COLOR),
      [{ color: REVEAL_COLOR, top: expected.reveal, height: 300 }], 'content that fades in');
    assert.deepEqual(placesOf(image, CARD_COLOR),
      [{ color: CARD_COLOR, top: expected.box + 50, height: 100 }], 'fixed inside a transformed box');
    assert.ok(Math.abs(image.height / image.scale - expected.cssHeight) <= 1);
    await waitUntilStill(page);
    assert.deepEqual(await trickyState(page), before, 'the page is as it was');
    await page.close();
  });

  test('スクロール中に伸びるページを追いかける', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?growing=1`);
    const result = await capture(page);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.complete, true);
    assert.equal(result.height, 3000 * DEVICE_SCALE);
    await page.close();
  });

  test('終わらないページで止まり、そのことを知らせる', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?growing=1000`);
    const result = await capture(page);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.complete, false);
    assert.match(result.tooltip, /not the whole page/);
    await page.close();
  });

  test('Esc で取り消され、ページは元の位置に戻る', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=15`, { scrollY: 700 });
    await press(page);
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    const result = await outcome();
    assert.equal(result.ok, false);
    assert.match(result.reason, /Canceled/);
    assert.equal(await page.evaluate(() => Math.round(scrollY)), 700);
    await page.close();
  });

  test('利用者が切り替えた先のタブは、決して撮らない', TIMEOUT, async () => {
    const other = await openPage(`${ORIGIN}/?sections=1`);
    const page = await openPage(`${ORIGIN}/?sections=15`);
    await press(page);
    await page.waitForTimeout(600);
    await other.bringToFront();
    const result = await outcome();
    assert.equal(result.ok, false);
    assert.match(result.reason, /switched to another tab/);
    await page.close();
    await other.close();
  });
});

describe('見えている範囲', () => {
  test('画面にあるものを、そのとおりに撮る', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`, { scrollY: 900 });
    await capture(page);
    const expected = await page.evaluate(() => ({ cssWidth: innerWidth, cssHeight: innerHeight }));
    const result = await captureVisible();
    assert.equal(result.ok, true, result.reason);
    const image = await inspectClipboardImage(page, expected);
    assert.deepEqual([image.width, image.height], [expected.cssWidth * DEVICE_SCALE, expected.cssHeight * DEVICE_SCALE]);
    assert.deepEqual(placesOf(image, HEADER_COLOR).map(({ top }) => top), [0]);
    assert.equal(image.topRightColor, HEADER_COLOR, 'the toast of the earlier capture is not in the image');
    assert.equal(await page.evaluate(() => Math.round(scrollY)), 900, 'the page did not move');
    await page.close();
  });

  test('ページ全体を撮れないブラウザのページでも動く', TIMEOUT, async () => {
    const page = await openPage('chrome://version');
    const full = await capture(page);
    assert.equal(full.ok, false);
    assert.equal(full.badge, '!');
    assert.match(full.tooltip, /Try capturing the visible area/);
    const visible = await captureVisible();
    assert.equal(visible.ok, true, visible.reason);
    await page.close();
  });
});

describe('ファイルへの保存', () => {
  const STAMP = '\\d{4}-\\d{2}-\\d{2} \\d{2}\\.\\d{2}\\.\\d{2}';
  const JPEG_CLOSE = 8; // JPEG は色を少しずらす。縁の近くがいちばん大きい

  test('ページ全体を、ページの名前を付けた PNG ファイルに保存する', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    await capture(page); // ボタンの右クリックのメニューを開いたときと同じく、activeTab を与える
    const expected = await measureSectionsPage(page);
    const { result, name, bytes } = await save(page, 'save-full-png');
    assert.equal(result.ok, true, result.reason);
    assert.match(name, new RegExp(`^Clip test page \\(3 sections\\) ${STAMP}\\.png$`));
    assert.equal(result.file, name);
    assert.match(result.tooltip, /^Clip: Saved as PNG\. Full page, \d+ × \d+ px$/);
    assert.ok(startsWith(bytes, PNG_SIGNATURE), 'ファイルは PNG');

    const image = await inspectImageFile(page, expected, bytes);
    assert.deepEqual([image.width, image.height], [result.width, result.height]);
    assert.deepEqual(placesOf(image, HEADER_COLOR).map(({ top }) => top), [0], '固定のヘッダーは先頭に 1 回だけ出る');
    assert.equal(image.topRightColor, HEADER_COLOR, '前の撮影の知らせは画像に写らない');
    assert.equal(image.bottomColor, FOOTER_COLOR, '画像はフッターで終わる');
    assert.deepEqual(image.sectionColors, expected.sectionCenters.map((_, i) => SECTION_COLORS[i % SECTION_COLORS.length]));
    assert.ok(Math.abs(image.height / image.scale - expected.cssHeight) <= 1, '画像はページと同じ高さ');
    await page.close();
  });

  test('ページ全体を JPEG ファイルに保存する', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    await capture(page);
    const expected = await measureSectionsPage(page);
    const { result, name, bytes } = await save(page, 'save-full-jpeg');
    assert.equal(result.ok, true, result.reason);
    assert.match(name, new RegExp(`^Clip test page \\(3 sections\\) ${STAMP}\\.jpg$`));
    assert.match(result.tooltip, /^Clip: Saved as JPEG\. Full page, \d+ × \d+ px$/);
    assert.ok(startsWith(bytes, JPEG_SIGNATURE), 'ファイルは JPEG');

    const image = await inspectImageFile(page, expected, bytes);
    assert.deepEqual([image.width, image.height], [result.width, result.height]);
    assert.ok(difference(image.bottomColor, FOOTER_COLOR) <= JPEG_CLOSE, `画像はフッターで終わる (${image.bottomColor})`);
    const wrong = expected.sectionCenters
      .map((_, i) => ({ section: i, is: image.sectionColors[i], shouldBe: SECTION_COLORS[i % SECTION_COLORS.length] }))
      .filter(({ is, shouldBe }) => difference(is, shouldBe) > JPEG_CLOSE);
    assert.deepEqual(wrong, [], 'どの節も、あるべき場所にある');
    await page.close();
  });

  test('見えている範囲を JPEG ファイルに保存し、クリップボードには触れない', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`, { scrollY: 900 });
    await capture(page);
    const expected = await page.evaluate(() => ({ cssWidth: innerWidth, cssHeight: innerHeight }));
    const copied = await inspectClipboardImage(page, expected);
    const { result, name, bytes } = await save(page, 'save-visible-jpeg');
    assert.equal(result.ok, true, result.reason);
    assert.match(name, new RegExp(`^Clip test page \\(3 sections\\) ${STAMP}\\.jpg$`));
    assert.match(result.tooltip, /^Clip: Saved as JPEG\. Visible area, \d+ × \d+ px$/);
    assert.ok(startsWith(bytes, JPEG_SIGNATURE), 'ファイルは JPEG');

    const image = await inspectImageFile(page, expected, bytes);
    assert.deepEqual([image.width, image.height], [expected.cssWidth * DEVICE_SCALE, expected.cssHeight * DEVICE_SCALE]);
    assert.equal(await page.evaluate(() => Math.round(scrollY)), 900, 'ページは動かない');
    const stillCopied = await inspectClipboardImage(page, expected);
    assert.deepEqual([stillCopied.width, stillCopied.height], [copied.width, copied.height],
      'クリップボードには、前にコピーしたページ全体が残っている');
    await page.close();
  });

  test('拡張機能が触れないページでは、保存できないと知らせる', TIMEOUT, async () => {
    const page = await openPage('chrome://version');
    await capture(page);
    const { result } = await save(page, 'save-visible-png');
    assert.equal(result.ok, false);
    assert.equal(result.badge, '!');
    assert.match(result.reason, /does not let extensions save files from this page/);
    await page.close();
  });

  test('メニューの項目とコマンドが何を頼んでいるかを知っている', TIMEOUT, async () => {
    const ids = ['full-clipboard', 'visible-clipboard', 'full-png', 'full-jpeg', 'visible-png', 'visible-jpeg',
      'save-full', 'save-full-gif'];
    const actions = await worker.evaluate((ids) => ids.map((id) => actionById(id)), ids);
    assert.deepEqual(actions.map((action) => action && [action.area, action.output]), [
      ['full', 'clipboard'],
      ['visible', 'clipboard'],
      ['full', 'png'],
      ['full', 'jpeg'],
      ['visible', 'png'],
      ['visible', 'jpeg'],
      null, // サブメニューであって、することではない
      null,
    ]);
    const commands = await worker.evaluate(() => COMMAND_ACTIONS);
    assert.deepEqual(commands, {
      'capture-full': 'full-clipboard',
      'capture-visible': 'visible-clipboard',
      'save-full-png': 'full-png',
      'save-full-jpeg': 'full-jpeg',
      'save-visible-png': 'visible-png',
      'save-visible-jpeg': 'visible-jpeg',
    });
  });
});

describe('設定', () => {
  const chooseForButton = (area, output) =>
    worker.evaluate(({ area, output }) => chrome.storage.local.set({ button: { area, output } }), { area, output });
  const forgetChoice = () => worker.evaluate(() => chrome.storage.local.clear());
  const buttonTooltip = () => worker.evaluate(() => chrome.action.getTitle({}));

  /** メニューの項目 id を押したことにして、結果と（保存したなら）ファイルの名前を返す。先にボタンを押すこと。 */
  async function chooseFromMenu(page, menuItemId) {
    await waitUntil(() => worker.evaluate(() => !busy));
    const download = page.waitForEvent('download', { timeout: 80_000 });
    download.catch(() => {});
    await worker.evaluate(async (menuItemId) => {
      globalThis.testOutcome = null;
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      chrome.contextMenus.onClicked.dispatch({ menuItemId }, tab);
    }, menuItemId);
    const result = await outcome();
    if (!result.ok || !result.file) return { result };
    return { result, name: (await download).suggestedFilename() };
  }

  after(forgetChoice);

  test('ツールバーのボタンは、最初はページ全体をクリップボードへ撮る', TIMEOUT, async () => {
    await forgetChoice();
    const page = await openPage(`${ORIGIN}/?sections=3`);
    const result = await capture(page);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.mode, 'full');
    assert.equal(result.file, null);
    await waitUntil(async () => (await buttonTooltip()) === 'Clip: capture the full page to the clipboard');
    await page.close();
  });

  test('ツールバーのボタンは選んだ撮り方で撮り、ツールチップもそう言う', TIMEOUT, async () => {
    await chooseForButton('visible', 'clipboard');
    try {
      await waitUntil(async () => (await buttonTooltip()) === 'Clip: capture the visible area to the clipboard');
      const page = await openPage(`${ORIGIN}/?sections=3`, { scrollY: 900 });
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.mode, 'visible');
      const expected = await page.evaluate(() => ({ cssWidth: innerWidth, cssHeight: innerHeight }));
      const image = await inspectClipboardImage(page, expected);
      assert.deepEqual([image.width, image.height], [expected.cssWidth * DEVICE_SCALE, expected.cssHeight * DEVICE_SCALE]);
      assert.equal(await page.evaluate(() => Math.round(scrollY)), 900, 'ページは動かない');
      await page.close();
    } finally {
      await forgetChoice();
    }
  });

  test('ツールバーのボタンは、ファイルに保存する撮り方も選べる', TIMEOUT, async () => {
    await chooseForButton('full', 'jpeg');
    try {
      await waitUntil(async () => (await buttonTooltip()) === 'Clip: save the full page as JPEG');
      const page = await openPage(`${ORIGIN}/?sections=3`);
      const download = page.waitForEvent('download', { timeout: 80_000 });
      download.catch(() => {});
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.mode, 'full');
      assert.equal(result.type, 'image/jpeg');
      const file = await download;
      assert.match(file.suggestedFilename(), /^Clip test page \(3 sections\) \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}\.jpg$/);
      assert.ok(startsWith(fs.readFileSync(await file.path()), JPEG_SIGNATURE), 'ファイルは JPEG');
      await page.close();
    } finally {
      await forgetChoice();
    }
  });

  test('知らない選択は無視して、ページ全体を撮る', TIMEOUT, async () => {
    await chooseForButton('visible', 'printer');
    try {
      const page = await openPage(`${ORIGIN}/?sections=3`);
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.mode, 'full');
      assert.equal(result.file, null);
      await page.close();
    } finally {
      await forgetChoice();
    }
  });

  test('すべての撮り方が、ボタンの設定に関係なく、ボタンのメニューにある', TIMEOUT, async () => {
    await chooseForButton('visible', 'clipboard');
    try {
      const page = await openPage(`${ORIGIN}/?sections=3`);
      await capture(page); // 本物の押下だけが activeTab を与える
      const ids = await worker.evaluate(() => ACTIONS.map(({ id }) => id));
      assert.deepEqual(ids, ['full-clipboard', 'visible-clipboard', 'full-png', 'full-jpeg', 'visible-png', 'visible-jpeg']);
      const done = [];
      for (const id of ids) {
        const { result, name } = await chooseFromMenu(page, id);
        assert.equal(result.ok, true, `${id}: ${result.reason}`);
        done.push([result.mode, result.type, name ? name.split('.').pop() : null]);
      }
      assert.deepEqual(done, [
        ['full', 'image/png', null],
        ['visible', 'image/png', null],
        ['full', 'image/png', 'png'],
        ['full', 'image/jpeg', 'jpg'],
        ['visible', 'image/png', 'png'],
        ['visible', 'image/jpeg', 'jpg'],
      ]);
      await page.close();
    } finally {
      await forgetChoice();
    }
  });

  test('ある撮り方のショートカットは、ボタンが別のことをしても、その撮り方のまま', TIMEOUT, async () => {
    await chooseForButton('visible', 'clipboard');
    try {
      const page = await openPage(`${ORIGIN}/?sections=3`);
      await capture(page);
      const modes = [];
      for (const command of ['capture-full', 'capture-visible']) {
        await waitUntil(() => worker.evaluate(() => !busy));
        await worker.evaluate(async (command) => {
          globalThis.testOutcome = null;
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          chrome.commands.onCommand.dispatch(command, tab);
        }, command);
        modes.push((await outcome()).mode);
      }
      assert.deepEqual(modes, ['full', 'visible']);
      await page.close();
    } finally {
      await forgetChoice();
    }
  });

  test('設定ページは、ボタンの選択を保存し、ショートカットを見せる', TIMEOUT, async () => {
    await forgetChoice();
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/options.html`);
    const radios = page.locator('input[name="button"]');
    await waitUntil(async () => (await radios.count()) === 6);
    assert.equal(await page.locator('input[value="full-clipboard"]').isChecked(), true, '最初の撮り方が選ばれている');

    await page.locator('input[value="full-png"]').check();
    await waitUntil(() => worker.evaluate(async () =>
      (await chrome.storage.local.get('button')).button?.output === 'png'));
    assert.deepEqual(await worker.evaluate(async () => (await chrome.storage.local.get('button')).button),
      { area: 'full', output: 'png' });
    await waitUntil(async () => (await page.locator('#saved').textContent()) === 'Saved.');

    // 開き直すと、選んだものが出る。
    await page.reload();
    await waitUntil(() => page.locator('input[value="full-png"]').isChecked());

    const rows = page.locator('#shortcuts tr');
    await waitUntil(async () => (await rows.count()) === 8);
    const keys = process.platform === 'darwin' ? ['⇧⌘1', '⇧⌘2'] : ['Ctrl+Shift+1', 'Ctrl+Shift+2'];
    assert.equal(await page.locator('[data-command="_execute_action"] kbd').textContent(), keys[0]);
    assert.equal(await page.locator('[data-command="capture-visible"] kbd').textContent(), keys[1]);
    assert.equal(await page.locator('[data-command="capture-full"] td').textContent(), 'Not set');
    assert.equal(await page.locator('[data-command="save-full-jpeg"] td').textContent(), 'Not set');
    assert.equal(await page.locator('[data-command="capture-full-preloaded"] td').textContent(), 'Not set');

    await page.locator('#change-shortcuts').click();
    await waitUntil(() => context.pages().some((other) => other.url() === 'chrome://extensions/shortcuts'));
    for (const other of context.pages()) if (other.url().startsWith('chrome://extensions')) await other.close();
    await page.close();
    await forgetChoice();
  });

  test('設定ページで、撮る前に画像を読み込ませるかを選べる。最初は選ばれていない', TIMEOUT, async () => {
    await forgetChoice();
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/options.html`);
    const box = page.locator('#preload');
    await box.waitFor();
    assert.equal(await box.isChecked(), false, '最初は、撮る前に読み込ませない');

    await box.check();
    await waitUntil(() => worker.evaluate(async () => (await chrome.storage.local.get('preload')).preload === true));
    await waitUntil(async () => (await page.locator('#preload-saved').textContent()) === 'Saved.');

    // 開き直すと、選んだものが出る。
    await page.reload();
    await waitUntil(() => page.locator('#preload').isChecked());

    await page.locator('#preload').uncheck();
    await waitUntil(() => worker.evaluate(async () => (await chrome.storage.local.get('preload')).preload === false));
    await page.close();
    await forgetChoice();
  });
});

describe(`遅れて読み込む画像 (device scale ${DEVICE_SCALE})`, () => {
  /** 遅い画像が届くまでの時間。撮影が画面ごとに画像を待つ 300 ms の 5 倍。 */
  const SLOW_MS = 1500;
  /** 動画から取った画面は色が数段ずれる。画像の緑と枠の白は、それよりずっと離れている。 */
  const CLOSE = 16;
  let opened = 0;

  const setPreload = (on) => worker.evaluate((on) => chrome.storage.local.set({ preload: on }), on);
  const forgetSettings = () => worker.evaluate(() => chrome.storage.local.clear());

  /**
   * 遅れて読み込む画像のページを開く。画像はキャッシュされないよう、ページごとに別のものにする。
   * options.sized が false なら、画像の高さを指定しない（pages.mjs の lazyImagesPage を見ること）。
   */
  function openLazyPage(how, delay, options = {}) {
    opened++;
    const sized = options.sized === false ? '&sized=0' : '';
    return openPage(`${ORIGIN}/?lazy=${how}&delay=${delay}${sized}&token=${opened}-${Date.now()}`, options);
  }

  /** 画像の枠の真ん中が、ページのどこにあるか。 */
  function measureLazyPage(page) {
    return page.evaluate(() => ({
      cssWidth: document.documentElement.clientWidth,
      cssHeight: document.documentElement.scrollHeight,
      sectionCenters: [...document.querySelectorAll('.frame')].map((frame) =>
        Math.round(frame.getBoundingClientRect().top + window.scrollY + frame.offsetHeight / 2)),
    }));
  }

  /** クリップボードの画像で、空白のまま（白い枠だけ）写った画像の番号。 */
  async function blankPictures(page, expected) {
    const image = await inspectClipboardImage(page, expected);
    return image.sectionColors
      .map((color, i) => ({ i, color }))
      .filter(({ color }) => difference(color, PICTURE_COLOR) > CLOSE);
  }

  after(forgetSettings);

  for (const how of ['lazy', 'script']) {
    test(`${how}: すぐ届く画像は、撮る前に読み込ませなくても、どれも写る`, TIMEOUT, async () => {
      await forgetSettings();
      const page = await openLazyPage(how, 0);
      const expected = await measureLazyPage(page);
      assert.equal(expected.sectionCenters.length, 4);
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.complete, true);
      assert.equal(result.preloaded, false, '最初は、撮る前に読み込ませない');
      assert.deepEqual(await blankPictures(page, expected), []);
      await page.close();
    });
  }

  for (const how of ['lazy', 'script']) {
    test(`${how}: 設定で選ぶと、撮る前にページの終わりまで流し、遅く届く画像も写す`, TIMEOUT, async (t) => {
      await setPreload(true);
      try {
        const page = await openLazyPage(how, SLOW_MS, { scrollY: 300 });
        const expected = await measureLazyPage(page);
        const result = await capture(page);
        assert.equal(result.ok, true, result.reason);
        assert.equal(result.complete, true);
        assert.equal(result.preloaded, true);
        assert.ok(result.preloadMs > 0);
        assert.deepEqual(await blankPictures(page, expected), [], 'どの画像も空白にならない');
        assert.ok(Math.abs(result.height / DEVICE_SCALE - expected.cssHeight) <= 1, '画像はページと同じ高さ');
        assert.equal(await page.evaluate(() => Math.round(scrollY)), 300, 'スクロールの位置は元に戻る');
        t.diagnostic(`${how}: 読み込ませるのに ${Math.round(result.preloadMs)} ms、全体で ${Math.round(result.totalMs)} ms`);
        await page.close();
      } finally {
        await forgetSettings();
      }
    });
  }

  test('画像を読み込ませてから撮るショートカットは、設定に関係なくそうする', TIMEOUT, async () => {
    await forgetSettings();
    // ボタンは見えている範囲を撮るようにしておく。ボタンを押しても、下の画像は読み込まれない。
    await worker.evaluate(() => chrome.storage.local.set({ button: { area: 'visible', output: 'clipboard' } }));
    try {
      const page = await openLazyPage('script', SLOW_MS);
      await capture(page); // 本物の押下だけが activeTab を与える
      const expected = await measureLazyPage(page);
      await waitUntil(() => worker.evaluate(() => !busy));
      await worker.evaluate(async () => {
        globalThis.testOutcome = null;
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        chrome.commands.onCommand.dispatch('capture-full-preloaded', tab);
      });
      const result = await outcome();
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.mode, 'full');
      assert.equal(result.file, null, 'クリップボードへ入れる');
      assert.equal(result.preloaded, true);
      assert.deepEqual(await blankPictures(page, expected), []);
      await page.close();
    } finally {
      await forgetSettings();
    }
  });

  test('撮る前に読み込ませるときは、高さの指定がなく届くまで高さが 0 の画像も、届くのを待つ', TIMEOUT, async (t) => {
    await forgetSettings();
    // ボタンは見えている範囲を撮るようにしておく。押してもページはスクロールしない。
    await worker.evaluate(() => chrome.storage.local.set({ button: { area: 'visible', output: 'clipboard' } }));
    try {
      const page = await openLazyPage('lazy', SLOW_MS, { sized: false });
      const opening = await page.evaluate(() => [...document.images].map((image) => ({
        complete: image.complete, height: image.getBoundingClientRect().height,
      })));
      assert.equal(opening.length, 4);
      assert.deepEqual(opening.map(({ complete }) => complete), [false, false, false, false], '開いた時点では、どれも届いていない');
      // 高さが 0 になることは Chrome の描き方によるので、合否にはせず控えるだけにする。
      t.diagnostic(`届く前の画像の高さ: ${opening.map(({ height }) => height).join(', ')} px`);

      await capture(page); // 本物の押下だけが activeTab を与える
      await waitUntil(() => worker.evaluate(() => !busy));
      // 撮影の前段だけを動かす。そのあとの撮影の間に画像が届いてしまうと、待ったかどうかが分からないからだ。
      const preloadMs = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        await injectPageScript(tab);
        await callPage(tab, 'prepare');
        const startedAt = performance.now();
        await callPage(tab, 'preload', Number.MAX_SAFE_INTEGER);
        return performance.now() - startedAt;
      });
      try {
        const loaded = await page.evaluate(() => [...document.images].map((image) => image.complete));
        assert.deepEqual(loaded, [true, true, true, true], '読み込ませ終えたときには、どの画像も届いている');
        assert.equal(await page.evaluate(() => Math.round(scrollY)), 0, '終えたら先頭へ戻る');
      } finally {
        await worker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          await callPage(tab, 'restore');
        });
      }
      assert.ok(preloadMs < 5000 + 3000 + 2000, `流すのと待つのの上限の中で終わる（${Math.round(preloadMs)} ms）`);
      await page.close();
    } finally {
      await forgetSettings();
    }
  });

  test('撮る前に読み込ませる設定は、見えている範囲を撮るときには何もしない', TIMEOUT, async () => {
    await setPreload(true);
    try {
      const page = await openLazyPage('lazy', 0, { scrollY: 900 });
      await capture(page);
      const result = await captureVisible();
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.preloaded, false);
      assert.equal(await page.evaluate(() => Math.round(scrollY)), 900, 'ページは動かない');
      await page.close();
    } finally {
      await forgetSettings();
    }
  });

  test('撮る前に読み込ませないと、遅く届く画像がいくつ空白になるかを測る（判定はしない）', TIMEOUT, async (t) => {
    await forgetSettings();
    for (const how of ['lazy', 'script']) {
      const page = await openLazyPage(how, SLOW_MS);
      const expected = await measureLazyPage(page);
      const result = await capture(page);
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.preloaded, false);
      const blank = await blankPictures(page, expected);
      // 機械によって揺れるので、数は合否にしない。
      t.diagnostic(`${how}: ${SLOW_MS} ms かかる画像 ${expected.sectionCenters.length} 枚のうち ${blank.length} 枚が空白。`
        + `撮るのに ${Math.round(result.totalMs)} ms`);
      await page.close();
    }
  });
});

describe('利用者への知らせ', () => {
  test('撮影のあとに知らせとチェック印を出し、どちらも消す', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=3`);
    const result = await capture(page);
    assert.equal(result.badge, '✓');
    assert.match(result.tooltip, /^Clip: Copied to the clipboard\. Full page, \d+ × \d+ px$/);
    assert.equal(await page.locator(TOAST).count(), 1);
    await page.waitForTimeout(3500);
    assert.equal(await page.locator(TOAST).count(), 0);
    await page.close();
  });

  test('失敗したときは、知らせと感嘆符を出す', TIMEOUT, async () => {
    const page = await openPage(`${ORIGIN}/?sections=${Math.ceil(70_000 / DEVICE_SCALE / 800)}`);
    const result = await capture(page);
    assert.equal(result.badge, '!');
    assert.match(result.tooltip, /^Clip: Could not capture this page\. /);
    assert.equal(await page.locator(TOAST).count(), 1);
    await page.close();
  });
});

describe('manifest', () => {
  test('debugger を使わず、必要なもの以外は求めない', TIMEOUT, async () => {
    const { permissions, host_permissions: hosts } = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.deepEqual(permissions,
      ['activeTab', 'scripting', 'clipboardWrite', 'contextMenus', 'tabCapture', 'offscreen', 'storage']);
    assert.equal(hosts, undefined);
  });

  test('ショートカットを登録する', TIMEOUT, async () => {
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    const shortcuts = Object.fromEntries(commands.map(({ name, shortcut }) => [name, shortcut]));
    const keys = process.platform === 'darwin' ? ['⇧⌘1', '⇧⌘2'] : ['Ctrl+Shift+1', 'Ctrl+Shift+2'];
    // 保存には専用のキーを付けない（macOS が ⇧⌘3 と ⇧⌘4 を自分のスクリーンショットに
    // 使うため）。使いたい人は chrome://extensions/shortcuts で決める。
    assert.deepEqual(shortcuts, {
      _execute_action: keys[0],
      'capture-visible': keys[1],
      'capture-full': '', // ボタンの設定に関係なくページ全体を撮る。最初はキーなし
      'capture-full-preloaded': '', // 撮る前に画像を読み込ませる。最初はキーなし
      'save-full-png': '',
      'save-full-jpeg': '',
      'save-visible-png': '',
      'save-visible-jpeg': '',
    });
  });

  test('ツールチップは、最初はボタンが最初にすることと合っている', TIMEOUT, async () => {
    const { manifestTitle, title } = await worker.evaluate(() => ({
      manifestTitle: chrome.runtime.getManifest().action.default_title,
      title: buttonTitle(DEFAULT_ACTION),
    }));
    assert.equal(manifestTitle, title);
  });
});
