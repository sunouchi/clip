/**
 * The ways Clip can capture: which part of the page, and where the image goes.
 *
 * Shared by background.js (the toolbar button, its menu and the shortcuts) and
 * options.js (the options page), so that both list the same ways in the same
 * order. Adding a way here adds it to the menu and to the options page.
 *
 * The options are kept in chrome.storage.local, never synced.
 */
const ACTIONS = [
  {
    id: 'full-clipboard',
    area: 'full',
    output: 'clipboard',
    title: 'Capture the full page to the clipboard',
  },
  {
    id: 'visible-clipboard',
    area: 'visible',
    output: 'clipboard',
    title: 'Capture the visible area to the clipboard',
  },
];

/** What the toolbar button does until the user chooses otherwise. */
const DEFAULT_ACTION = ACTIONS[0];

/** Where the choice for the toolbar button is stored, as { area, output }. */
const BUTTON_KEY = 'button';

/** Returns the way with this id, or null. */
function actionById(id) {
  return ACTIONS.find((action) => action.id === id) ?? null;
}

/**
 * Returns the way the toolbar button captures, from what chrome.storage.local
 * holds. Anything missing or unknown, such as a way a later version removed,
 * means the default.
 */
function buttonAction(stored) {
  const wanted = stored?.[BUTTON_KEY];
  return ACTIONS.find(({ area, output }) => area === wanted?.area && output === wanted?.output) ?? DEFAULT_ACTION;
}

/** What to store to have the toolbar button capture this way. */
function storedButton(action) {
  return { [BUTTON_KEY]: { area: action.area, output: action.output } };
}

/** The tooltip of the toolbar button when it captures this way. */
function buttonTitle(action) {
  return `Clip: ${action.title.charAt(0).toLowerCase()}${action.title.slice(1)}`;
}

Object.assign(globalThis, { ACTIONS, DEFAULT_ACTION, BUTTON_KEY, actionById, buttonAction, storedButton, buttonTitle });
