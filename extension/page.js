/**
 * Clip のうち、撮られるページの中で動く部分。拡張の隔離された世界で
 * 動くので、ページ自身のスクリプトからは見えない。
 *
 * ページをスクロールし、撮っている間はページを見られる形に保ち、
 * 終わったら全部を元に戻し、知らせ（toast）を出し、画像をファイルに保存する。
 *
 * 撮るたびに注入し直す。だから、前の版の拡張が残したものは、
 * これで置き換わる。
 */
(() => {
  const TOAST_ATTRIBUTE = 'data-clip-toast';
  const MARK_ATTRIBUTE = 'data-clip-mark';
  const MARK_CELLS = 10; // 白が 1 つ、黒が 1 つ、あとの 8 つが数を表す
  /** 撮る前に画像を読み込ませるとき、流すのに使う時間と、そのあと画像を待つ時間の上限。 */
  const PRELOAD_SCROLL_MS = 5000;
  const PRELOAD_IMAGES_MS = 3000;
  const SCROLL_KEYS = new Set([
    ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End',
  ]);

  /** 撮影のあとに元へ戻すべきもの。撮影中でなければ null。 */
  let session = null;

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  /** ページが描かれるまで待つ。ただし、描かれていなくても止まらない。 */
  const nextPaint = () => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
    setTimeout(done, 150);
  });

  const scroller = () => document.scrollingElement ?? document.documentElement;

  // ------------------------------------------------------------------ 撮影

  async function prepare() {
    restore(); // 前の撮影が途中で切れていたときのため
    await clearToast();
    if (window.visualViewport && Math.abs(window.visualViewport.scale - 1) > 0.01) {
      throw new Error('ページが指で拡大されています。元の大きさに戻してから、もう一度撮ってください。');
    }

    session = {
      x: window.scrollX,
      y: window.scrollY,
      styles: [], // [element, property, value, priority]。古いものが先
      fixed: new Map(), // 要素 -> 'first' | 'last' | 'always'
      hidden: new Set(),
      settled: new WeakSet(), // すでに処理した sticky の要素
      canceled: false,
      input: new AbortController(),
    };
    holdStill();

    const root = document.documentElement;
    for (const element of [root, document.body]) {
      if (!element) continue;
      setStyle(element, 'scroll-snap-type', 'none');
      setStyle(element, 'overflow-anchor', 'none');
    }
    // 重ねて出るスクロールバー（macOS の既定）は、スクロールすると現れて
    // 絵に写ってしまう。ふつうのスクロールバーは場所をとるので、隠すと
    // レイアウトが変わる。そちらは、画像から切り落とす。
    if (window.innerWidth === scroller().clientWidth) setStyle(root, 'scrollbar-width', 'none');

    return {
      width: scroller().clientWidth,
      height: scroller().scrollHeight,
      scale: window.devicePixelRatio,
    };
  }

  /** ある位置までスクロールし、そこでページが整うのを待って、見えているものを説明する。 */
  async function scrollTo(y) {
    throwIfCanceled();
    hideMark();
    jumpTo(y);
    await nextPaint();
    tidyPinnedElements(y === 0);
    finishTransitions();
    await waitForImages(300);
    await nextPaint();
    throwIfCanceled();
    return describeView();
  }

  /**
   * 撮る前に、ページの終わりまで 1 画面ずつ流して、近づくまで読み込まない
   * 画像（loading="lazy" や、スクロールを見て src を入れるスクリプト）に
   * 読み込みを始めさせる。画面ごとには待たず、通り過ぎたあとで、まとめて
   * 届くのを待つ。そのほうが、画像が並んで届くので速い。
   *
   * 時間がかかりすぎるページでは、途中で切り上げて撮る。終わらないページ
   * では、maxHeight（CSS ピクセル）で止める。撮影と同じく、Esc でやめられる。
   * 最後に先頭へ戻り、そのときのページの高さを返す。
   */
  async function preload(maxHeight) {
    throwIfCanceled();
    const startedAt = performance.now();
    const elapsed = () => performance.now() - startedAt;
    jumpTo(0);
    await nextPaint();
    for (;;) {
      throwIfCanceled();
      if (isAtBottom() || elapsed() > PRELOAD_SCROLL_MS) break;
      const root = scroller();
      const from = window.scrollY;
      if (from + root.clientHeight >= maxHeight) break;
      jumpTo(from + root.clientHeight);
      await nextPaint();
      if (window.scrollY <= from) break; // これ以上スクロールしない
    }
    await waitForImages(PRELOAD_IMAGES_MS, { anywhere: true });
    throwIfCanceled();
    jumpTo(0);
    await nextPaint();
    return scroller().scrollHeight;
  }

  function describeView() {
    const root = scroller();
    return {
      scrollY: window.scrollY,
      viewportWidth: root.clientWidth, // スクロールバーを除く
      viewportHeight: root.clientHeight,
      pageHeight: root.scrollHeight,
      scale: window.devicePixelRatio,
      seam: markHeight() + 2,
      atBottom: isAtBottom(),
    };
  }

  // ------------------------------------------------------------------ 印

  /**
   * 窓の下の縁に、黒と白のマスで数を描く。これが写っている動画のコマは、
   * スクロールも含めて、それより前のことがすべて終わったあとに取られたと
   * 分かる。印が覆う行は次の画面から取るので、画像には残らない。
   *
   * 数のあとには、止まらないマスを 1 つ置く。Chrome はページに変化が
   * あったときにコマを送るが、ときどき変化を見逃す。そのあとページが
   * 止まったままだと、待っているコマがいつまでも来なくなる。
   */
  function showMark(mark) {
    throwIfCanceled();
    hideMark();
    const cell = Math.max(8, Math.ceil(16 / window.devicePixelRatio));
    const left = 32; // 窓の角の丸みを避ける
    const height = markHeight();
    const host = css(document.createElement('div'), {
      all: 'initial', display: 'flex', position: 'fixed', inset: 'auto', left: `${left}px`, bottom: '0',
      width: `${cell * (MARK_CELLS + 1)}px`, height: `${height}px`, margin: '0', padding: '0', border: '0',
      overflow: 'hidden', 'pointer-events': 'none', 'z-index': '2147483647',
    });
    host.setAttribute(MARK_ATTRIBUTE, '');
    host.popover = 'manual';
    const shadow = host.attachShadow({ mode: 'closed' }); // ページのスタイルが届かないようにする
    const addCell = (color) => {
      const element = css(document.createElement('div'), { width: `${cell}px`, height: `${height}px`, background: color });
      shadow.append(element);
      return element;
    };
    for (let i = 0; i < MARK_CELLS; i++) {
      const light = i === 0 || (i > 1 && (mark >> (MARK_CELLS - 1 - i)) & 1);
      addCell(light ? '#fff' : '#000');
    }
    addCell('#000').animate({ opacity: [0, 1] }, { duration: 500, iterations: Infinity, direction: 'alternate' });
    document.documentElement.append(host);
    try {
      host.showPopover();
    } catch {
      // z-index で間に合わせるしかない。
    }
    return { left, cell, cells: MARK_CELLS, height };
  }

  function hideMark() {
    for (const mark of document.querySelectorAll(`[${MARK_ATTRIBUTE}]`)) mark.remove();
  }

  function markHeight() {
    return Math.ceil(6 / window.devicePixelRatio);
  }

  function isAtBottom() {
    const root = scroller();
    return window.scrollY + root.clientHeight >= root.scrollHeight - 1;
  }

  function jumpTo(y) {
    window.scrollTo({ left: 0, top: y, behavior: 'instant' });
  }

  function restore() {
    hideMark();
    if (!session) return;
    const { x, y, styles, input } = session;
    session = null;
    input.abort();
    // transition は最後に戻す。何かがふわっと現れ直すことがないようにするため。
    const undo = styles.reverse();
    for (const entry of undo) if (entry[1] !== 'transition') putBack(entry);
    void document.documentElement.offsetHeight;
    for (const entry of undo) if (entry[1] === 'transition') putBack(entry);
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
  }

  function putBack([element, property, value, priority]) {
    if (value) element.style.setProperty(property, value, priority);
    else element.style.removeProperty(property);
    if (element.getAttribute('style') === '') element.removeAttribute('style');
  }

  function setStyle(element, property, value) {
    const { style } = element;
    session.styles.push([element, property, style.getPropertyValue(property), style.getPropertyPriority(property)]);
    style.setProperty(property, value, 'important');
  }

  /** こちらがスクロールしている間は、利用者にスクロールさせない。Esc で撮影をやめる。 */
  function holdStill() {
    const options = { capture: true, passive: false, signal: session.input.signal };
    const block = (event) => event.preventDefault();
    window.addEventListener('wheel', block, options);
    window.addEventListener('touchmove', block, options);
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (session) session.canceled = true;
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (SCROLL_KEYS.has(event.key)) {
        event.preventDefault();
      }
    }, options);
  }

  function throwIfCanceled() {
    if (!session) throw new Error('撮影が途中で切れました。');
    if (session.canceled) throw new Error('撮るのをやめました。');
  }

  // ------------------------------------------------ ヘッダー、バー、背景幕

  /**
   * ページをスクロールしても動かない要素は、画面ごとに何度も写ってしまう。
   * それぞれ 1 回だけ見せる。窓の上に貼りついたものは最初の画面で、
   * 下に貼りついたものは最後の画面で見せる。
   *
   * 画面ごとに毎回動かす。ページはよく、スクロールされてからはじめて
   * ヘッダーを貼りつけるからだ。
   */
  function tidyPinnedElements(isFirst) {
    const isLast = isAtBottom();
    const found = [];
    for (const element of everyElement(document)) {
      const { position } = getComputedStyle(element);
      if (position === 'fixed' && !session.fixed.has(element)) found.push(element);
      else if (position === 'sticky' && !session.settled.has(element)) unstick(element);
    }
    for (const element of keepPinnedToWindow(found)) {
      session.fixed.set(element, whenToShow(element));
    }
    for (const [element, when] of session.fixed) {
      const show = when === 'always' || (isFirst && isLast) || (when === 'first' ? isFirst : isLast);
      if (show) reveal(element);
      else hide(element);
    }
  }

  /** 文書の要素。shadow root の中にあるものも含む。 */
  function* everyElement(root) {
    for (const element of root.querySelectorAll('*')) {
      yield element;
      const shadow = element.shadowRoot;
      if (shadow) yield* everyElement(shadow);
    }
  }

  /**
   * transform のかかった要素の中の position: fixed は、その要素と一緒に
   * スクロールする。ページを少し動かして、動かなかった要素だけを残す。
   */
  function keepPinnedToWindow(elements) {
    if (elements.length === 0) return elements;
    const y = window.scrollY;
    const before = elements.map((element) => element.getBoundingClientRect().top);
    jumpTo(isAtBottom() ? y - 10 : y + 10);
    const moved = window.scrollY - y;
    const pinned = elements.filter((element, i) =>
      moved === 0 || Math.abs(element.getBoundingClientRect().top - before[i]) < Math.abs(moved) / 2);
    jumpTo(y);
    return pinned;
  }

  function whenToShow(element) {
    const rect = element.getBoundingClientRect();
    const coversWindow = rect.width >= window.innerWidth * 0.9 && rect.height >= window.innerHeight * 0.9;
    if (coversWindow) return Number(getComputedStyle(element).zIndex) < 0 ? 'always' : 'first';
    return rect.top + rect.height / 2 < window.innerHeight / 2 ? 'first' : 'last';
  }

  function hide(element) {
    if (session.hidden.has(element)) return;
    session.hidden.add(element);
    setStyle(element, 'transition', 'none');
    setStyle(element, 'opacity', '0'); // visibility と違って、子要素が上書きできない
  }

  function reveal(element) {
    if (!session.hidden.delete(element)) return;
    const index = session.styles.findLastIndex(([target, property]) => target === element && property === 'opacity');
    putBack(session.styles.splice(index, 1)[0]);
  }

  /** 窓に貼りつく要素を、ページの中の本来の場所に戻す。 */
  function unstick(element) {
    session.settled.add(element);
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (parent === document.body || parent === document.documentElement) break;
      const { overflowY } = getComputedStyle(parent);
      if (overflowY !== 'visible' && overflowY !== 'clip') return; // 内側のスクロール領域に貼りついている
    }
    setStyle(element, 'position', 'relative');
    for (const side of ['top', 'right', 'bottom', 'left']) setStyle(element, side, 'auto');
  }

  // ------------------------------------------------------------ 待つ

  /** スクロールで現れるときに、ふわっと出たりスライドして入ったりする内容は、途中の姿を撮ってしまう。 */
  function finishTransitions() {
    for (const animation of document.getAnimations()) {
      if (!(animation instanceof CSSTransition)) continue;
      try {
        animation.finish();
      } catch {
        // 終わらせられない。そのままにする。
      }
    }
  }

  /**
   * 読み込み中の画像が届くのを、limitMs まで待つ。ふだんは窓に見えている画像
   * だけを待つ。anywhere が true なら、上下はページのどこにある画像でも待つ。
   *
   * anywhere のときも、表示されていない画像（display: none の中など）と、
   * 横に窓の外へ外れた画像（カルーセルの隠れた絵など）は待たない。
   * loading="lazy" のそれらは近づくまで読み込みを始めないので、待つと
   * 上限まで止まるだけになる。大きさで見分けてはいけない。width と height
   * の指定のない画像は、届くまで高さが 0 になる。
   */
  async function waitForImages(limitMs, { anywhere = false } = {}) {
    const loading = [...document.images].filter((image) => {
      if (image.complete) return false;
      const { top, bottom, left, right } = image.getBoundingClientRect();
      if (anywhere) return image.checkVisibility() && right >= 0 && left <= window.innerWidth;
      return bottom > 0 && top < window.innerHeight;
    });
    if (loading.length === 0) return;
    await Promise.race([
      Promise.all(loading.map((image) => image.decode().catch(() => {}))),
      sleep(limitMs),
    ]);
  }

  // ------------------------------------------------------------------ 知らせ

  /** まだ出ている知らせを消す。次の撮影に写らないようにするため。 */
  async function clearToast() {
    const toasts = document.querySelectorAll(`[${TOAST_ATTRIBUTE}]`);
    if (toasts.length === 0) return;
    for (const toast of toasts) toast.remove();
    await nextPaint();
  }

  /**
   * 撮影の結果を見せる。成功のときは、カメラのようにページ全体が一瞬
   * 光り、撮れたものの小さな絵も付く。
   *
   * 見た目は CSSOM と Web Animations API だけで付ける。ページの
   * content security policy が、スタイルシートを止めることがあるからだ。
   */
  async function showToast({ ok, title, detail, thumbnail }) {
    for (const old of document.querySelectorAll(`[${TOAST_ATTRIBUTE}]`)) old.remove();
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const host = document.createElement('div');
    host.setAttribute(TOAST_ATTRIBUTE, '');
    host.setAttribute('role', 'status');
    host.lang = 'ja'; // ページの言語に合わせた漢字の形にならないようにする
    host.popover = 'manual'; // 最前面の層。ダイアログなどすべての上に出る
    css(host, {
      all: 'initial', display: 'block', position: 'fixed', inset: '0', width: '100vw', height: '100vh',
      margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'hidden',
      'pointer-events': 'none', 'z-index': '2147483647',
    });
    const shadow = host.attachShadow({ mode: 'closed' });

    const card = css(document.createElement('div'), {
      position: 'absolute', top: '16px', right: '16px', 'max-width': '340px', 'box-sizing': 'border-box',
      display: 'flex', 'align-items': 'center', gap: '14px', padding: '12px 18px 12px 12px',
      'border-radius': '14px', background: 'rgba(24, 24, 27, 0.96)', color: '#fff',
      border: `1px solid ${ok ? 'rgba(255, 255, 255, 0.16)' : '#ff7b72'}`,
      'box-shadow': '0 12px 40px rgba(0, 0, 0, 0.35)',
      font: '13px/1.4 system-ui, -apple-system, sans-serif',
    });
    if (thumbnail) card.append(await drawThumbnail(thumbnail));
    card.append(drawMark(ok));

    const text = document.createElement('div');
    const heading = css(document.createElement('div'), { 'font-weight': '600', 'font-size': '14px' });
    heading.textContent = title;
    const small = css(document.createElement('div'), { color: 'rgba(255, 255, 255, 0.72)', 'margin-top': '2px' });
    small.textContent = detail;
    text.append(heading, small);
    card.append(text);

    if (ok && !calm) {
      const flash = css(document.createElement('div'), { position: 'absolute', inset: '0', background: '#fff', opacity: '0' });
      shadow.append(flash);
      flash.animate({ opacity: [0.75, 0] }, { duration: 420, easing: 'ease-out' });
    }
    shadow.append(card);
    document.documentElement.append(host);
    try {
      host.showPopover();
    } catch {
      // 最前面の層がなくても、z-index のおかげで見える。
    }

    const slide = calm ? ['none', 'none'] : ['translateY(-12px) scale(0.96)', 'none'];
    card.animate({ opacity: [0, 1], transform: slide }, { duration: 180, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)' });

    // 読むものがあるときは長く出す。await はしない。撮影はもう終わっている。
    sleep(ok ? 2600 : 7000)
      .then(() => card.animate({ opacity: [1, 0] }, { duration: 220, fill: 'forwards' }).finished)
      .catch(() => {})
      .then(() => host.remove());
  }

  /** canvas に描く。ページの content security policy が data: の画像を止めることがあるからだ。 */
  async function drawThumbnail(base64) {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return css(canvas, {
      width: `${bitmap.width / 2}px`, height: `${bitmap.height / 2}px`, flex: 'none',
      'border-radius': '6px', 'box-shadow': '0 0 0 1px rgba(255, 255, 255, 0.25)',
    });
  }

  function drawMark(ok) {
    const mark = css(document.createElement('div'), {
      width: '24px', height: '24px', 'border-radius': '50%', flex: 'none', display: 'flex',
      'align-items': 'center', 'justify-content': 'center', color: '#fff',
      background: ok ? '#2da44e' : '#cf222e', font: 'bold 15px/1 system-ui, sans-serif',
    });
    mark.textContent = ok ? '✓' : '!';
    return mark;
  }

  function css(element, properties) {
    for (const [name, value] of Object.entries(properties)) element.style.setProperty(name, value, 'important');
    return element;
  }

  // ------------------------------------------------------------ 保存

  /**
   * ページの中のリンクを押したときと同じやり方でファイルを保存する。
   * そうすれば、ダウンロードを扱う権限が要らない。保存先は、Chrome が
   * 普通のダウンロードと同じに、ダウンロードフォルダにするか、聞いてくる。
   *
   * 画像は数十 MB になることがあり、メッセージ 1 通には入らないので、
   * 何回かに分けて受け取る。
   */
  let fileParts = [];

  function startFile() {
    fileParts = [];
  }

  function addToFile(base64) {
    if (typeof Uint8Array.fromBase64 === 'function') {
      fileParts.push(Uint8Array.fromBase64(base64));
      return;
    }
    const binary = atob(base64);
    fileParts.push(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
  }

  function saveFile(name, type) {
    const blob = new Blob(fileParts, { type });
    fileParts = [];
    const url = URL.createObjectURL(blob);
    // 文書には入れない。ページ自身のスクリプトに、押したことを見せないため。
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    // ダウンロードは押したあとに blob を読む。十分な時間を与える。
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return blob.size;
  }

  // ------------------------------------------------------------ 入り口

  const functions = { prepare, preload, scrollTo, showMark, restore, clearToast, showToast, startFile, addToFile, saveFile };

  globalThis.clipPage = {
    /** 注入したコードの例外は Chrome が握りつぶすので、代わりに返す。 */
    async call(name, args) {
      try {
        return { value: await functions[name](...args) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
})();
