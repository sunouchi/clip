/**
 * Names the file an image is saved to: the title of the page and when it was
 * captured, like "Example Domain 2026-11-25 14.30.05.png".
 *
 * The time uses dots, not colons, because colons are not allowed in file
 * names on Windows and show up as slashes in the Finder.
 */

/** The longest part of a file name taken from the page title, in characters. */
const MAX_TITLE_LENGTH = 80;

const FILE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' };

/** Joins the parts of emoji like a family or a rainbow flag. Not to be removed. */
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x200d);

/**
 * Returns a file name for an image of the page with this title and address,
 * captured at `date` (local time), of type 'image/png' or 'image/jpeg'.
 */
function fileName(title, url, date, type) {
  const name = cleanTitle(title) || hostOf(url) || 'Clip';
  return `${name} ${timestamp(date)}.${FILE_EXTENSIONS[type] ?? 'png'}`;
}

/** Makes a page title safe to use as a file name on every system, or returns ''. */
function cleanTitle(title) {
  let name = String(title ?? '')
    // Invisible and direction-changing characters.
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) => (character === ZERO_WIDTH_JOINER ? character : ' '))
    // Not allowed in file names on Windows, or path separators elsewhere.
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const characters = Array.from(name); // not to cut a character in half
  if (characters.length > MAX_TITLE_LENGTH) name = characters.slice(0, MAX_TITLE_LENGTH).join('');
  // Hidden files start with a dot; Windows drops dots and spaces at the end.
  return name.replace(/^[.\s]+/u, '').replace(/[.\s]+$/u, '');
}

function hostOf(url) {
  try {
    return cleanTitle(new URL(url).hostname);
  } catch {
    return '';
  }
}

/** 2026-11-25 14.30.05 */
function timestamp(date) {
  const two = (value) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}.${two(date.getMinutes())}.${two(date.getSeconds())}`;
  return `${day} ${time}`;
}
