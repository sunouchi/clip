// Clip の撮り方の一覧と、ツールバーのボタンの選択を保存から読み戻すところの単体テスト。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../extension/actions.js', import.meta.url), 'utf8'), context);
const {
  ACTIONS, DEFAULT_ACTION, BUTTON_KEY, COMMAND_ACTIONS, actionById, saveType, buttonAction, storedButton, buttonTitle,
  PRELOAD_KEY, PRELOAD_COMMAND, PRELOAD_COMMAND_ACTION, wantsPreload, storedPreload,
} = context;

test('撮る前に画像を読み込ませるのは、最初はしない', () => {
  assert.equal(wantsPreload({}), false);
  assert.equal(wantsPreload(undefined), false);
  assert.equal(wantsPreload(null), false);
});

test('撮る前に画像を読み込ませるのは、true が保存されているときだけ', () => {
  assert.equal(wantsPreload({ [PRELOAD_KEY]: true }), true);
  for (const value of [false, 'true', 1, {}, null]) {
    assert.equal(wantsPreload({ [PRELOAD_KEY]: value }), false, JSON.stringify(value));
  }
});

test('画像を読み込ませる設定は、保存して読み戻せる。ボタンの選択とは別の場所に置く', () => {
  assert.notEqual(PRELOAD_KEY, BUTTON_KEY);
  for (const on of [true, false]) {
    const stored = JSON.parse(JSON.stringify(storedPreload(on)));
    assert.deepEqual(Array.from(Object.keys(stored)), [PRELOAD_KEY]);
    assert.equal(wantsPreload(stored), on);
  }
});

test('画像を読み込ませてから撮るコマンドは、ページ全体をクリップボードへ撮る', () => {
  assert.equal(PRELOAD_COMMAND in COMMAND_ACTIONS, false, 'ふつうのコマンドとは別に扱う');
  const action = actionById(PRELOAD_COMMAND_ACTION);
  assert.equal(action.area, 'full');
  assert.equal(action.output, 'clipboard');
});

test('ボタンは、最初はページ全体をクリップボードへ撮る', () => {
  assert.equal(DEFAULT_ACTION.area, 'full');
  assert.equal(DEFAULT_ACTION.output, 'clipboard');
  assert.equal(buttonAction({}), DEFAULT_ACTION);
  assert.equal(buttonAction(undefined), DEFAULT_ACTION);
});

test('撮り方はどれも、範囲と行き先の組み合わせが違い、id もそれぞれ持つ', () => {
  const combinations = ACTIONS.map(({ area, output }) => `${area}/${output}`);
  assert.equal(new Set(combinations).size, ACTIONS.length);
  assert.equal(new Set(ACTIONS.map(({ id }) => id)).size, ACTIONS.length);
  for (const { area, output } of ACTIONS) {
    assert.ok(['full', 'visible'].includes(area), area);
    assert.ok(['clipboard', 'png', 'jpeg'].includes(output), output);
  }
  assert.equal(ACTIONS.length, 6, '範囲 2 つ × 行き先 3 つ');
  assert.deepEqual(Array.from(ACTIONS.map(({ id }) => id).slice(0, 2)), ['full-clipboard', 'visible-clipboard']);
});

test('行き先がファイルの撮り方だけが、保存するファイルの種類を持つ', () => {
  assert.deepEqual(Array.from(ACTIONS.map((action) => saveType(action))),
    [null, null, 'image/png', 'image/jpeg', 'image/png', 'image/jpeg']);
});

test('保存したものは、どれも読み戻せる', () => {
  for (const action of ACTIONS) {
    const stored = JSON.parse(JSON.stringify(storedButton(action))); // ストレージが返す形
    assert.deepEqual(Array.from(Object.keys(stored)), [BUTTON_KEY]);
    assert.equal(buttonAction(stored), action);
  }
});

test('知らないものは、すべて最初の撮り方に戻る', () => {
  for (const wanted of [null, 'visible', {}, { area: 'visible' }, { area: 'visible', output: 'printer' },
    { area: 'selection', output: 'clipboard' }]) {
    assert.equal(buttonAction({ [BUTTON_KEY]: wanted }), DEFAULT_ACTION, JSON.stringify(wanted));
  }
});

test('撮り方を id で探せる。知らない id には何も返さない', () => {
  assert.equal(actionById('visible-clipboard').area, 'visible');
  assert.equal(actionById('full-jpeg').output, 'jpeg');
  assert.equal(actionById('full'), null);
  assert.equal(actionById(undefined), null);
});

test('コマンドは、どれも一覧にある撮り方を指す', () => {
  for (const [command, id] of Object.entries(COMMAND_ACTIONS)) {
    assert.ok(actionById(id), `${command} → ${id}`);
  }
  assert.equal(new Set(Object.values(COMMAND_ACTIONS)).size, ACTIONS.length, 'どの撮り方にもコマンドが 1 つある');
});

test('ツールチップは、ボタンがすることを言う', () => {
  assert.equal(buttonTitle(DEFAULT_ACTION), 'Clip: capture the full page to the clipboard');
  assert.equal(buttonTitle(actionById('visible-clipboard')), 'Clip: capture the visible area to the clipboard');
  assert.equal(buttonTitle(actionById('full-jpeg')), 'Clip: save the full page as JPEG');
});
