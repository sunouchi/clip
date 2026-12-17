/**
 * 設定ページ。ツールバーのボタンがすること、撮る前に画像を読み込ませるか、
 * ショートカットキーを変える場所への案内。
 *
 * 選んだらすぐ保存する。ショートカットキーを変えられるのは Chrome だけで、
 * chrome://extensions/shortcuts にある。このページは、いまのキーを見せて、
 * そのページを開く。
 */

const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

const choices = document.getElementById('button');
const saved = document.getElementById('saved');
const shortcuts = document.getElementById('shortcuts');
const preload = document.getElementById('preload');
const preloadSaved = document.getElementById('preload-saved');

async function showButtonChoices() {
  const current = buttonAction(await chrome.storage.local.get(BUTTON_KEY));
  choices.replaceChildren(...ACTIONS.map((action) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'button';
    input.value = action.id;
    input.checked = action === current;
    label.append(input, action.title);
    return label;
  }));
}

choices.addEventListener('change', async ({ target }) => {
  const action = actionById(target.value);
  if (!action) return;
  try {
    await chrome.storage.local.set(storedButton(action));
    saved.textContent = 'Saved.';
  } catch (error) {
    saved.textContent = `Could not save: ${error.message}`;
  }
});

async function showPreload() {
  preload.checked = wantsPreload(await chrome.storage.local.get(PRELOAD_KEY));
}

preload.addEventListener('change', async () => {
  try {
    await chrome.storage.local.set(storedPreload(preload.checked));
    preloadSaved.textContent = 'Saved.';
  } catch (error) {
    preloadSaved.textContent = `Could not save: ${error.message}`;
  }
});

async function showShortcuts() {
  const commands = await chrome.commands.getAll();
  shortcuts.replaceChildren(...commands.map(({ name, description, shortcut }) => {
    const row = document.createElement('tr');
    const what = document.createElement('th');
    what.scope = 'row';
    what.textContent = name === '_execute_action' ? 'Capture as the toolbar button does' : description;
    const keys = document.createElement('td');
    if (shortcut) {
      const kbd = document.createElement('kbd');
      kbd.textContent = shortcut;
      keys.append(kbd);
    } else {
      keys.textContent = 'Not set';
      keys.className = 'note';
    }
    row.dataset.command = name;
    row.append(what, keys);
    return row;
  }));
}

// リンクでは chrome:// のページへ行けないが、拡張機能ならタブで開ける。
document.getElementById('change-shortcuts').addEventListener('click', () => {
  chrome.tabs.create({ url: SHORTCUTS_PAGE });
});

// Chrome のショートカットのページから戻ったら、そこで変えたものを見せる。
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') showShortcuts();
});

// ほかの設定ページや、あとの版が選択を変えることがある。
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && BUTTON_KEY in changes) showButtonChoices();
  if (area === 'local' && PRELOAD_KEY in changes) showPreload();
});

showButtonChoices();
showPreload();
showShortcuts();
