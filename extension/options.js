/**
 * The options page: what the toolbar button does, and where to change the
 * shortcuts.
 *
 * A choice is saved as soon as it is made. Shortcuts can only be changed by
 * Chrome itself, at chrome://extensions/shortcuts; this page shows them and
 * opens that page.
 */

const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

const choices = document.getElementById('button');
const saved = document.getElementById('saved');
const shortcuts = document.getElementById('shortcuts');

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

// Links cannot lead to chrome:// pages, but extensions can open them in a tab.
document.getElementById('change-shortcuts').addEventListener('click', () => {
  chrome.tabs.create({ url: SHORTCUTS_PAGE });
});

// Coming back from Chrome's shortcuts page, show what was changed there.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') showShortcuts();
});

// Another options page, or a later version, may change the choice.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && BUTTON_KEY in changes) showButtonChoices();
});

showButtonChoices();
showShortcuts();
