/**
 * Clip の撮り方の一覧。ページのどこを撮るか（area）と、画像をどこへ出すか
 * （output）の組み合わせ。
 *
 * background.js（ツールバーのボタン、そのメニュー、ショートカットキー）と
 * options.js（設定ページ）が、この一覧を共有する。同じ撮り方が同じ順番で
 * 並ぶようにするため。ここに足せば、メニューにも設定ページにも出る。
 *
 * 設定は chrome.storage.local に置く。同期はしない。
 */
const ACTIONS = [
  { id: 'full-clipboard', area: 'full', output: 'clipboard', title: 'Capture the full page to the clipboard' },
  { id: 'visible-clipboard', area: 'visible', output: 'clipboard', title: 'Capture the visible area to the clipboard' },
  { id: 'full-png', area: 'full', output: 'png', title: 'Save the full page as PNG' },
  { id: 'full-jpeg', area: 'full', output: 'jpeg', title: 'Save the full page as JPEG' },
  { id: 'visible-png', area: 'visible', output: 'png', title: 'Save the visible area as PNG' },
  { id: 'visible-jpeg', area: 'visible', output: 'jpeg', title: 'Save the visible area as JPEG' },
];

/** 利用者が選ぶまで、ツールバーのボタンがすること。 */
const DEFAULT_ACTION = ACTIONS[0];

/** ツールバーのボタンの選択を置く場所。{ area, output } で入っている。 */
const BUTTON_KEY = 'button';

/** このコマンドが決まって頼む撮り方。ボタンの設定には左右されない。 */
const COMMAND_ACTIONS = {
  'capture-full': 'full-clipboard',
  'capture-visible': 'visible-clipboard',
  'save-full-png': 'full-png',
  'save-full-jpeg': 'full-jpeg',
  'save-visible-png': 'visible-png',
  'save-visible-jpeg': 'visible-jpeg',
};

/** この id の撮り方。なければ null。 */
function actionById(id) {
  return ACTIONS.find((action) => action.id === id) ?? null;
}

/** この撮り方で保存するファイルの種類。クリップボードへ入れるなら null。 */
function saveType(action) {
  return action.output === 'clipboard' ? null : `image/${action.output}`;
}

/**
 * chrome.storage.local に入っているものから、ツールバーのボタンの撮り方を返す。
 * 何も無いときと、あとの版で無くなった撮り方のように知らないものは、
 * 最初の撮り方になる。
 */
function buttonAction(stored) {
  const wanted = stored?.[BUTTON_KEY];
  return ACTIONS.find(({ area, output }) => area === wanted?.area && output === wanted?.output) ?? DEFAULT_ACTION;
}

/** この撮り方をボタンの撮り方にするために、保存するもの。 */
function storedButton(action) {
  return { [BUTTON_KEY]: { area: action.area, output: action.output } };
}

/** ボタンがこの撮り方をするときの、ボタンのツールチップ。 */
function buttonTitle(action) {
  return `Clip: ${action.title.charAt(0).toLowerCase()}${action.title.slice(1)}`;
}

Object.assign(globalThis, {
  ACTIONS, DEFAULT_ACTION, BUTTON_KEY, COMMAND_ACTIONS, actionById, saveType, buttonAction, storedButton, buttonTitle,
});
