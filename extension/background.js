/**
 * Clip: ページ全体を撮って、ボタンを 1 回押すだけでクリップボードに入れる。
 *
 * ページを上から下までスクロールし、画面をつなぎ合わせて 1 枚の PNG にする。
 * 画面は tabs.captureVisibleTab() で撮る。正確に撮れるが、1 秒に 2 回までしか
 * 撮れない。長いページでは、その制限を待つことになる画面を、代わりに
 * tabCapture で動画から取る。そして、色は正確に撮った画面に合わせて直す
 * （yuv.js を見ること）。
 *
 * chrome.debugger でページ全体を一度に描かせれば、もっと速い。
 * バージョン 0.1 はそうしていた。だがそうすると、撮るたびに Chrome が
 * 「このブラウザのデバッグを開始しました」という帯を出す。拡張からは消せない。
 *
 * 画像は、クリップボードに入る。または、ダウンロードフォルダに PNG か
 * JPEG のファイルとして保存する。どちらにするかは、ツールバーのボタンなら
 * 設定ページで選ぶ。メニューとショートカットは、項目ごとに決まっている
 * （撮り方の一覧は actions.js）。
 *
 * ブラウザの外には何も出さない。通信もしない。保存するのは、ツールバーの
 * ボタンの撮り方と、撮る前に画像を読み込ませるかの設定だけで、
 * chrome.storage.local に置く。
 */

importScripts('yuv.js', 'filename.js', 'actions.js');

const BADGE_MS = 2500;

/** JPEG のエンコードの画質（0〜1）。文字がくっきり残る高さにしてある。 */
const JPEG_QUALITY = 0.92;

/** 画像をページへ渡すときの 1 回の大きさ。メッセージ 1 通で運べる量に収めるため。 */
const FILE_PART_BYTES = 4 * 1024 * 1024;

const CANNOT_SCROLL = 'Chrome does not let extensions scroll this page. Try capturing the visible area.';
const CANNOT_SAVE = 'Chrome does not let extensions save files from this page. Copy it to the clipboard instead.';

/** Chrome の canvas の大きさの上限。つなぎ合わせた画像の上限でもある。 */
const MAX_IMAGE_SIDE = 65535;
const MAX_IMAGE_AREA = 16384 * 16384;

/** 撮るのが速すぎると Chrome に言われたとき、何ミリ秒後にやり直すか。 */
const QUOTA_RETRY_MS = 25;

/**
 * この時間の中で撮り終えられるうちは、Chrome の 1 秒に 2 回までの制限を
 * 待って、画面を正確に撮る。画面 6 枚ほどまでなら足りる。
 * それより長いページでは、待つ時間のない画面を動画から取る。
 */
const limits = { exactMs: 2500 };

/** 制限を待つ最長の時間と、画面 1 枚を動画から取るのにかかる時間。 */
const QUOTA_WAIT_MS = 1000;
const FILM_MS = 120;

/** 動画の開始とコマを待つ時間。これを過ぎたら動画なしで先へ進む。 */
const VIDEO_START_MS = 2000;
const VIDEO_FRAME_MS = 1000;

/**
 * ページはスクロール中に伸びることがある（遅れて読み込む画像、終わらない
 * フィードなど）。伸びたぶんは、始めの高さのこの倍率までは追いかけ、
 * それを超えたら止める。
 */
const MAX_GROWTH = 1.5;

/** 撮影は 1 つの制限を分け合うので、1 回に 1 つだけ動かす。 */
let busy = false;

// ツールバーのボタンと、そのショートカット（_execute_action）は、
// 設定ページで選んだ撮り方で撮る。
chrome.action.onClicked.addListener(async (tab) => run(tab, await getButtonAction()));

// ボタンの設定に関係なく、いつも同じ撮り方をするショートカット。
chrome.commands.onCommand.addListener((command, tab) => {
  // 設定に関係なく、撮る前に画像を読み込ませる。
  if (command === PRELOAD_COMMAND) {
    run(tab, actionById(PRELOAD_COMMAND_ACTION), { preload: true });
    return;
  }
  const action = actionById(COMMAND_ACTIONS[command]);
  if (action) run(tab, action);
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const area of ['full', 'visible']) {
      for (const action of ACTIONS.filter((one) => one.area === area && one.output === 'clipboard')) {
        chrome.contextMenus.create({ id: action.id, title: action.title, contexts: ['action'] });
      }
    }
    // Chrome がここに出すのは最大 6 項目まで。保存はサブメニューにして余地を残す。
    for (const [area, what] of [['full', 'the full page'], ['visible', 'the visible area']]) {
      const saves = ACTIONS.filter((one) => one.area === area && one.output !== 'clipboard');
      const parentId = `save-${area}`;
      chrome.contextMenus.create({ id: parentId, title: `Save ${what} as`, contexts: ['action'] });
      for (const action of saves) {
        chrome.contextMenus.create({ id: action.id, parentId, title: action.output.toUpperCase(), contexts: ['action'] });
      }
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const action = actionById(info.menuItemId);
  if (action) run(tab, action);
});

/** ツールバーのボタンがすること。設定ページで選んだもの。 */
async function getButtonAction() {
  const stored = await chrome.storage.local.get(BUTTON_KEY).catch(() => ({}));
  return buttonAction(stored);
}

/**
 * ボタンのツールチップに、することを言わせる。撮ったことのあるタブには
 * そのタブ専用のツールチップがあるので、そちらも直す。
 */
async function updateButtonTitle() {
  const title = buttonTitle(await getButtonAction());
  await chrome.action.setTitle({ title }).catch(() => {});
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(tabs.map(({ id }) => chrome.action.setTitle({ tabId: id, title }).catch(() => {})));
}

chrome.runtime.onStartup.addListener(updateButtonTitle);
chrome.runtime.onInstalled.addListener(updateButtonTitle);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && BUTTON_KEY in changes) updateButtonTitle();
});

/** 撮る前に画像を読み込ませる設定になっているか。 */
async function getPreloadSetting() {
  const stored = await chrome.storage.local.get(PRELOAD_KEY).catch(() => ({}));
  return wantsPreload(stored);
}

/**
 * タブを撮り、画像を撮り方が決めた行き先（クリップボードかファイル）に入れて、結果を利用者に知らせる。
 * options.preload が true なら、設定に関係なく、撮る前に画像を読み込ませる（ページ全体のときだけ）。
 */
async function run(tab, action, options = {}) {
  if (tab?.id === undefined || busy) return;
  const mode = action.area;
  const save = saveType(action);
  busy = true;
  const startedAt = performance.now();
  const startedOn = new Date(); // ファイル名に使う。現地の時刻
  try {
    // ファイルはページを通して保存する。撮る前に、それができるか確かめる。
    if (save) await injectPageScript(tab, CANNOT_SAVE);
    const type = save ?? 'image/png';
    const preload = mode === 'full' && (options.preload === true || (await getPreloadSetting()));
    const shot = mode === 'visible' ? await captureVisibleArea(tab, type) : await captureFullPage(tab, type, { preload });
    const capturedAt = performance.now();
    let file = null;
    if (save) {
      const now = await chrome.tabs.get(tab.id).catch(() => tab); // タイトルが変わっているかもしれない
      file = fileName(now.title, now.url, startedOn, type);
      await saveToFile(tab, shot.image, file);
    } else {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': shot.image })]);
    }
    const totalMs = performance.now() - startedAt;
    const stats = {
      mode, type, file, ...shot, image: undefined, thumbnail: undefined,
      bytes: shot.image.size, outputMs: totalMs - (capturedAt - startedAt), totalMs,
    };
    const done = file ? `saved ${file},` : 'copied';
    console.info(`[clip] ${done} ${shot.width} × ${shot.height} px in ${Math.round(totalMs)} ms`, stats);
    await report(tab, { ok: true, ...stats, thumbnail: shot.thumbnail });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn('[clip] capture failed:', reason);
    await report(tab, { ok: false, mode, reason });
  } finally {
    busy = false;
  }
}

/** convertToBlob() に渡す指定。 */
function encoding(type) {
  return type === 'image/jpeg' ? { type, quality: JPEG_QUALITY } : { type };
}

/** 画像をページに渡す。ページがダウンロードとして保存する（page.js の saveFile を見ること）。 */
async function saveToFile(tab, blob, name) {
  await callPage(tab, 'startFile');
  for (let start = 0; start < blob.size; start += FILE_PART_BYTES) {
    const bytes = new Uint8Array(await blob.slice(start, start + FILE_PART_BYTES).arrayBuffer());
    await callPage(tab, 'addToFile', bytesToBase64(bytes));
  }
  await callPage(tab, 'saveFile', name, blob.type);
}

// ------------------------------------------------------------------ 撮影

/** タブでいま見えているところを、指定の種類の画像として撮る。 */
async function captureVisibleArea(tab, type) {
  // Chrome 自身のページは、この方法で撮れるがスクリプトは動かせない。
  // だから、消すべき前の知らせもそこには出ていない。
  await injectPageScript(tab).then(() => callPage(tab, 'clearToast')).catch(() => {});
  const png = await captureScreen(tab);
  const bitmap = await createImageBitmap(png);
  const { width, height } = bitmap;
  const thumbnail = await makeThumbnail(bitmap, width, height);
  let image = png;
  if (type !== 'image/png') {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0);
    image = await canvas.convertToBlob(encoding(type));
  }
  bitmap.close();
  return { image, thumbnail, width, height, screens: 1, filmed: 0, complete: true, preloaded: false, preloadMs: 0 };
}

/**
 * ページをスクロールしながら、全体を、指定の種類の画像として撮る。
 *
 * preload が true なら、撮る前にページの終わりまで一度流して、遅れて読み込む
 * 画像に読み込ませる（page.js の preload を見ること）。撮影そのものも上から
 * 下へスクロールするが、画面ごとに画像を待つのは短い。遅い画像が空白で写る
 * のを減らす代わりに、そのぶん遅くなる。
 */
async function captureFullPage(tab, type, { preload = false } = {}) {
  await injectPageScript(tab);
  const page = await callPage(tab, 'prepare');
  try {
    checkImageSize(page.width * page.scale, page.height * page.scale);
    // 終わらないページで止める高さは、流す前の高さから決める。
    const maxHeight = page.height * MAX_GROWTH;
    let preloadMs = 0;
    if (preload) {
      const loadingFrom = performance.now();
      showProgress(tab, 0);
      const height = await callPage(tab, 'preload', maxHeight);
      checkImageSize(page.width * page.scale, Math.min(height, maxHeight) * page.scale);
      preloadMs = performance.now() - loadingFrom;
    }
    // 読み込ませた時間は、正確に撮るための時間には数えない。
    const startedAt = performance.now();
    const fitsInTime = (ms) => performance.now() - startedAt + ms <= limits.exactMs;
    const image = new TallImage();
    const video = new Video(tab);
    let y = 0;
    let complete = true;
    let drawing = Promise.resolve();

    try {
      for (;;) {
        const view = await callPage(tab, 'scrollTo', y);
        const bottom = image.plan(view);
        if (bottom === null) {
          complete = false; // ページがこれ以上スクロールしなかった
          break;
        }

        // 最後の画面は必ず正確に撮る。全体を描くので、コマを見分ける印が
        // そのまま写ってしまうからだ。
        const screensLeft = Math.ceil((view.pageHeight - bottom) / (view.viewportHeight - view.seam));
        let png = await tryCaptureScreen(tab);
        if (!png && fitsInTime(QUOTA_WAIT_MS + screensLeft * FILM_MS)) png = await captureScreen(tab);
        let frame = null;
        if (!view.atBottom && (png ? video.isOpen : video.isWanted)) frame = await video.film(view);
        if (!png && !frame) png = await captureScreen(tab);

        if (png) {
          // 次の画面をスクロールしている間に、デコードして描く。
          const previous = drawing;
          drawing = (async () => {
            await previous;
            await image.draw(png, view);
          })();
          drawing.catch(() => {}); // 失敗は下の await で報告される
        }
        if (frame) image.addFrame(frame, view, { exact: Boolean(png) });

        const allExactMs = (screensLeft / 2) * QUOTA_WAIT_MS;
        if (y === 0 && !fitsInTime(allExactMs)) video.open(await pngSize(png));

        showProgress(tab, bottom / view.pageHeight);
        if (view.atBottom) break;
        if (bottom >= maxHeight) {
          complete = false; // 終わらないページ
          break;
        }
        y = Math.floor(bottom) - 1;
      }
    } finally {
      await video.close();
    }
    await drawing;

    // 画像にする前にページを元に戻す。長い画像のエンコードは時間がかかる。
    await callPage(tab, 'restore');
    const { canvas, width, height, screens, filmed } = image.finish();
    const [encoded, thumbnail] = await Promise.all([
      canvas.convertToBlob(encoding(type)),
      makeThumbnail(canvas, width, height),
    ]);
    return { image: encoded, thumbnail, width, height, screens, filmed, complete, preloaded: preload, preloadMs };
  } finally {
    await callPage(tab, 'restore').catch(() => {}); // 2 回目は何もしない
  }
}

/** タブの見えているところを PNG で 1 枚撮る。必要なら Chrome の制限を待つ。 */
async function captureScreen(tab) {
  for (;;) {
    const png = await tryCaptureScreen(tab);
    if (png) return png;
    await sleep(QUOTA_RETRY_MS);
  }
}

/** タブの見えているところを PNG で 1 枚撮る。Chrome の制限に引っかかったら null を返す。 */
async function tryCaptureScreen(tab) {
  await requireActive(tab);
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (error) {
    if (String(error?.message).includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND')) return null;
    throw error;
  }
  await requireActive(tab);
  const bytes = base64ToBytes(dataUrl.slice(dataUrl.indexOf(',') + 1));
  return new Blob([bytes], { type: 'image/png' });
}

/** PNG の大きさをヘッダーから読む。 */
async function pngSize(png) {
  const header = new DataView(await png.slice(0, 24).arrayBuffer());
  return { width: header.getUint32(16), height: header.getUint32(20) };
}

/**
 * captureVisibleTab() は、いちばん手前にあるタブを撮る。それがまだ、
 * 撮るように頼まれたタブであることを確かめる。
 */
async function requireActive(tab) {
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (!now) throw new Error('The tab was closed.');
  if (!now.active || now.windowId !== tab.windowId) throw new Error('You switched to another tab.');
}

/** この幅の画像が、どこまで高くできるか。 */
function maxImageHeight(width) {
  return Math.min(MAX_IMAGE_SIDE, Math.floor(MAX_IMAGE_AREA / width));
}

function checkImageSize(width, height) {
  if (height > maxImageHeight(width)) {
    const pixels = Math.round(height).toLocaleString('en-US');
    throw new Error(`The page is too long to fit in one image (${pixels} px tall).`);
  }
}

/**
 * すぐには撮れない画面のために、タブを動画から取る。
 *
 * あくまで助けだ。動画が始まらないときやコマが来ないときは閉じて、
 * 全部の画面を正確に撮る。そのぶん遅くなるだけだ。
 */
class Video {
  #tab;
  #opening = null;
  #state = 'unused'; // このあと 'opening'、'open'、'closed' になる
  #mark = 0;

  constructor(tab) {
    this.#tab = tab;
  }

  get isOpen() {
    return this.#state === 'open';
  }

  get isWanted() {
    return this.#state === 'opening' || this.#state === 'open';
  }

  /** 画面とぴったり同じ大きさで、裏で動画から取り始める。 */
  open({ width, height }) {
    if (width % 2 || height % 2) return; // 動画は偶数の大きさしか扱えない
    this.#state = 'opening';
    this.#opening = within(VIDEO_START_MS, this.#start(width, height)).then(
      () => { if (this.#state === 'opening') this.#state = 'open'; },
      (error) => this.#giveUp(error),
    );
  }

  async #start(width, height) {
    await closeOffscreenDocument();
    await chrome.offscreen.createDocument({
      url: 'video.html',
      reasons: ['USER_MEDIA'],
      justification: 'Film the tab while it is scrolled, to capture long pages quickly.',
    });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: this.#tab.id });
    await this.#send('start', { streamId, width, height });
    if (this.#state !== 'opening') await closeOffscreenDocument(); // 開始が間に合わなかった
  }

  /** いま画面にあるもののコマを返す。取れなければ null。 */
  async film(view) {
    // 待っている間、動くのは印だけになる。これがないと、最初のコマが
    // いつまでも来ないことがある。
    if (this.#state === 'opening') await callPage(this.#tab, 'showMark', 0);
    await this.#opening;
    if (!this.isOpen) return null;
    this.#mark = (this.#mark % 255) + 1;
    const mark = this.#mark;
    const { left, cell, cells, height } = await callPage(this.#tab, 'showMark', mark);
    const { scale, viewportHeight } = view;
    const channel = new BroadcastChannel('clip-video');
    try {
      const arrival = new Promise((resolve) => {
        channel.onmessage = ({ data }) => { if (data.mark === mark) resolve(data.frame); };
      });
      await this.#send('grab', {
        mark,
        left: left * scale,
        cell: cell * scale,
        cells,
        row: Math.round((viewportHeight - height / 2) * scale),
      });
      return await within(VIDEO_FRAME_MS, arrival);
    } catch (error) {
      this.#giveUp(error);
      return null;
    } finally {
      channel.close();
    }
  }

  async close() {
    if (this.#state === 'unused') return;
    this.#state = 'closed';
    await this.#opening;
    await closeOffscreenDocument();
  }

  #giveUp(error) {
    console.warn('[clip] going on without video:', error.message);
    this.#state = 'closed';
  }

  async #send(type, message) {
    const { error } = await chrome.runtime.sendMessage({ target: 'video', type, ...message });
    if (error) throw new Error(error);
  }
}

async function closeOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument().catch(() => {});
}

/**
 * 画面を上から下へつなぎ合わせて、1 枚の画像にする。
 *
 * plan() は、画面のどの行が新しいかを決める。draw() はそれを描く。
 * 分けてあるのは、画面のデコード中もスクロールを進められるようにするためだ。
 */
class TallImage {
  #canvas = null;
  #context = null;
  #rows = 0; // ここまでに割り当てた画像の行数
  #screens = 0;
  #lastScreen = Infinity; // 最後の画面の先頭の行（最後の画面が決まってから入る）
  #filmed = []; // 画像に現像するコマ
  #samples = []; // 正確にも撮った画面のコマ

  /**
   * この画面を足すと、画像がページのどこまで届くかを、CSS ピクセルで返す。
   * この画面に新しいものが何もなければ null。
   */
  plan(view) {
    const top = Math.round(view.scrollY * view.scale);
    const visible = Math.round(view.viewportHeight * view.scale);
    const margin = view.atBottom ? 0 : Math.ceil(view.seam * view.scale);
    const end = top + visible - margin;
    if (end <= this.#rows) return null;
    // 最後の画面は、1 つ前の画面と重なる行も含めて全部描く。
    // 窓の下に貼りついたものが写るのは、そこだけだからだ。
    const from = view.atBottom ? Math.min(top, this.#rows) : this.#rows;
    view.rows = { top, from: Math.max(from, top), end };
    if (view.atBottom) this.#lastScreen = view.rows.from;
    this.#rows = end;
    this.#screens++;
    return end / view.scale;
  }

  /** 動画のコマを足す。新しい画面のものでも、正確にも撮った画面のものでもよい。 */
  addFrame(frame, view, { exact }) {
    (exact ? this.#samples : this.#filmed).push({ frame, view });
  }

  async draw(png, view) {
    const bitmap = await createImageBitmap(png);
    const { top, from, end } = view.rows;
    const width = Math.min(bitmap.width, Math.round(view.viewportWidth * view.scale));
    this.#fit(width, end, Math.round(view.pageHeight * view.scale));
    this.#context.drawImage(bitmap, 0, from - top, width, end - from, 0, from, width, end - from);
    bitmap.close();
  }

  /** 撮れた行までで切った、出来上がりの画像を返す。 */
  finish() {
    const filmed = this.#filmed.length;
    this.#developFrames();
    return { ...this.#resize(this.#rows), screens: this.#screens, filmed };
  }

  /** 動画から取った画面を、最後に描く。正確に撮った画面から分かることを全部使う。 */
  #developFrames() {
    if (this.#filmed.length === 0) return;
    const palette = new Palette();
    const width = this.#canvas.width;
    for (const { frame, view } of this.#samples) {
      const { top, from, end } = this.#rowsOf(view);
      if (end > from) palette.learn(frame, this.#context.getImageData(0, from, width, end - from), from - top);
    }
    for (const { frame, view } of this.#filmed) {
      const { top, from, end } = this.#rowsOf(view);
      if (end <= from) continue;
      this.#fit(width, end, Math.round(view.pageHeight * view.scale));
      this.#context.putImageData(palette.develop(frame, from - top, end - top, width), 0, from);
    }
    this.#samples = [];
    this.#filmed = [];
  }

  /** 画面の行のうち、最後の画面が上から描かれた行を除いたもの。 */
  #rowsOf({ rows: { top, from, end } }) {
    return { top, from, end: Math.min(end, this.#lastScreen) };
  }

  /** canvas が `end` まで届くようにする。できれば、ページの残りの分の余地も取る。 */
  #fit(width, end, pageEnd) {
    checkImageSize(width, end);
    const height = Math.min(maxImageHeight(width), Math.max(end, pageEnd));
    if (!this.#canvas) {
      this.#canvas = new OffscreenCanvas(width, height);
      this.#context = this.#canvas.getContext('2d', { alpha: false });
    } else if (end > this.#canvas.height) {
      this.#resize(height);
    }
  }

  #resize(height) {
    if (height !== this.#canvas.height) {
      const resized = new OffscreenCanvas(this.#canvas.width, height);
      const context = resized.getContext('2d', { alpha: false });
      context.drawImage(this.#canvas, 0, 0);
      this.#canvas = resized;
      this.#context = context;
    }
    return { canvas: this.#canvas, width: this.#canvas.width, height: this.#canvas.height };
  }
}

/** 知らせに載せる、画像の小さな絵。base64 の PNG にする。縦に長い画像は下を切る。 */
async function makeThumbnail(source, width, height) {
  const WIDTH = 128;
  const HEIGHT = 160;
  // 見分けがつく幅が残るなら、ページ全体を見せる。
  const scale = Math.max(Math.min(WIDTH / width, HEIGHT / height), 56 / width);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.min(HEIGHT, Math.round(height * scale)));
  const canvas = new OffscreenCanvas(w, h);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, h / scale, 0, 0, w, h);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

// ------------------------------------------------------ ページとのやり取り

async function injectPageScript(tab, reason = CANNOT_SCROLL) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
  } catch {
    throw new Error(reason);
  }
}

/** page.js がページの隔離された世界に定義した関数を呼ぶ。 */
async function callPage(tab, name, ...args) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (name, args) => globalThis.clipPage.call(name, args),
    args: [name, args],
  });
  // 注入したコードの例外は Chrome が握りつぶすので、page.js が返してくる。
  if (!result) throw new Error('The page went away.');
  if (result.error) throw new Error(result.error);
  return result.value;
}

// ------------------------------------------------------------ 利用者への知らせ

function showProgress(tab, fraction) {
  const percent = Math.min(99, Math.round(fraction * 100));
  chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#57606a' }).catch(() => {});
  chrome.action.setBadgeTextColor({ tabId: tab.id, color: '#ffffff' }).catch(() => {});
  chrome.action.setBadgeText({ tabId: tab.id, text: `${percent}%` }).catch(() => {});
}

/** 撮影の結果を知らせる。ページの中の知らせと、ボタンのバッジと吹き出しで伝える。 */
async function report(tab, outcome) {
  const tabId = tab.id;
  const size = `${outcome.width} × ${outcome.height} px`;
  const what = outcome.mode === 'visible' ? 'Visible area' : 'Full page';
  const format = outcome.type === 'image/jpeg' ? 'JPEG' : 'PNG';
  const done = outcome.file ? `Saved as ${format}` : 'Copied to the clipboard';
  const partly = outcome.file ? 'Saved, but not the whole page' : 'Copied, but not the whole page';
  const toast = outcome.ok
    ? {
        ok: true,
        title: outcome.complete ? done : partly,
        detail: outcome.complete ? `${what}, ${size}` : `The rest could not be scrolled to. ${size}`,
        thumbnail: outcome.thumbnail,
      }
    : { ok: false, title: 'Could not capture this page', detail: outcome.reason };

  // スクリプトを動かせないページには知らせを出さない。バッジだけになる。
  const toasted = callPage(tab, 'showToast', toast).catch(() => {});
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: outcome.ok ? '#1a7f37' : '#cf222e' });
    await chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' });
    await chrome.action.setBadgeText({ tabId, text: outcome.ok ? '✓' : '!' });
    await chrome.action.setTitle({ tabId, title: `Clip: ${toast.title}. ${toast.detail}` });
  } catch {
    return; // 撮っている間にタブが閉じられた。
  }
  await toasted;
  setTimeout(async () => {
    if (busy) return; // 別の撮影がバッジを使っている
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    if (outcome.ok) chrome.action.setTitle({ tabId, title: buttonTitle(await getButtonAction()) }).catch(() => {});
  }, BADGE_MS);
}

// ------------------------------------------------------------------ 補助

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** その promise と同じ結果で終わる。時間がかかりすぎたら失敗にする。 */
function within(ms, promise) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function base64ToBytes(base64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(base64);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
