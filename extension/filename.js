/**
 * 画像を保存するファイルの名前を付ける。ページのタイトルと撮った日時で、
 * 「Example Domain 2026-11-25 14.30.05.png」のようにする。
 *
 * 時刻の区切りはコロンでなくドットにする。コロンは Windows のファイル名に
 * 使えず、Finder ではスラッシュに見えるため。
 */

/** ファイル名のうち、ページのタイトルから取る部分の最大の文字数。 */
const MAX_TITLE_LENGTH = 80;

const FILE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' };

/** 家族や虹の旗のような絵文字の部品をつなぐ文字。取り除いてはいけない。 */
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x200d);

/**
 * このタイトルとアドレスのページを `date`（現地の時刻）に撮った、
 * 'image/png' か 'image/jpeg' の画像のファイル名を返す。
 */
function fileName(title, url, date, type) {
  const name = cleanTitle(title) || hostOf(url) || 'Clip';
  return `${name} ${timestamp(date)}.${FILE_EXTENSIONS[type] ?? 'png'}`;
}

/** ページのタイトルを、どの環境でもファイル名に使える形にする。使えるものが残らなければ ''。 */
function cleanTitle(title) {
  let name = String(title ?? '')
    // 見えない文字と、文字の向きを変える文字。
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) => (character === ZERO_WIDTH_JOINER ? character : ' '))
    // Windows のファイル名に使えない文字と、ほかの環境でのパスの区切り。
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const characters = Array.from(name); // 文字を途中で切らないため
  if (characters.length > MAX_TITLE_LENGTH) name = characters.slice(0, MAX_TITLE_LENGTH).join('');
  // 先頭がドットのファイルは隠しファイルになり、Windows は末尾のドットと空白を落とす。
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
