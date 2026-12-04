// Unit tests for the ways Clip can capture, and for reading the choice of the
// toolbar button back from storage.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../extension/actions.js', import.meta.url), 'utf8'), context);
const { ACTIONS, DEFAULT_ACTION, BUTTON_KEY, actionById, buttonAction, storedButton, buttonTitle } = context;

test('the button captures the full page to the clipboard at first', () => {
  assert.equal(DEFAULT_ACTION.area, 'full');
  assert.equal(DEFAULT_ACTION.output, 'clipboard');
  assert.equal(buttonAction({}), DEFAULT_ACTION);
  assert.equal(buttonAction(undefined), DEFAULT_ACTION);
});

test('every way is a different combination of area and output, with its own id', () => {
  const combinations = ACTIONS.map(({ area, output }) => `${area}/${output}`);
  assert.equal(new Set(combinations).size, ACTIONS.length);
  assert.equal(new Set(ACTIONS.map(({ id }) => id)).size, ACTIONS.length);
  for (const { area } of ACTIONS) assert.ok(['full', 'visible'].includes(area), area);
  assert.deepEqual(ACTIONS.map(({ id }) => id).slice(0, 2), ['full-clipboard', 'visible-clipboard']);
});

test('reads back every way it stores', () => {
  for (const action of ACTIONS) {
    const stored = JSON.parse(JSON.stringify(storedButton(action))); // as storage hands it back
    assert.deepEqual(Object.keys(stored), [BUTTON_KEY]);
    assert.equal(buttonAction(stored), action);
  }
});

test('falls back to the default for anything it does not know', () => {
  for (const wanted of [null, 'visible', {}, { area: 'visible' }, { area: 'visible', output: 'printer' },
    { area: 'selection', output: 'clipboard' }]) {
    assert.equal(buttonAction({ [BUTTON_KEY]: wanted }), DEFAULT_ACTION, JSON.stringify(wanted));
  }
});

test('finds ways by id, and nothing for unknown ids', () => {
  assert.equal(actionById('visible-clipboard').area, 'visible');
  assert.equal(actionById('full'), null);
  assert.equal(actionById(undefined), null);
});

test('the tooltip says what the button does', () => {
  assert.equal(buttonTitle(DEFAULT_ACTION), 'Clip: capture the full page to the clipboard');
  assert.equal(buttonTitle(actionById('visible-clipboard')), 'Clip: capture the visible area to the clipboard');
});
