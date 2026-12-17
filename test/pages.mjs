// テストで使う作り物のページ。本物のサイトや本物の画面では絶対に試さない。
// 撮ったものに、個人の情報が入っていることがあるからだ。

export const SECTION_COLORS = ['#e3f2fd', '#fff3e0', '#e8f5e9', '#fce4ec', '#ede7f6'];
export const HEADER_COLOR = '#c62828';
export const FOOTER_COLOR = '#111111';

/**
 * ページ全体を撮るときによく失敗する要素を入れたページ。
 * 固定のヘッダー（いちばん上に 1 回だけ写るべき）、viewport の単位で
 * 大きさを決めたブロック（利用者が見た高さのままであるべき）、
 * 色が決まっている番号つきの節（すべて所定の位置にあるべき）、
 * 暗い色のフッター（画像のいちばん最後に来るべき）。
 */
export function sectionsPage(count, sectionHeight = 800) {
  const sections = Array.from({ length: count }, (_, i) =>
    `<section style="height:${sectionHeight}px;background:${SECTION_COLORS[i % SECTION_COLORS.length]}">${i + 1}</section>`,
  ).join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip test page (${count} sections)</title>
<style>
  html, body { margin: 0 }
  header { position: fixed; top: 0; left: 0; right: 0; height: 60px; z-index: 10; background: ${HEADER_COLOR};
           color: #fff; font: bold 24px system-ui; display: flex; align-items: center; padding-left: 24px }
  main { padding-top: 60px }
  .hero { height: 100vh; background: repeating-linear-gradient(45deg, #fafafa, #fafafa 20px, #ddd 20px, #ddd 40px) }
  .hero, section { display: flex; align-items: center; justify-content: center; font: bold 120px system-ui }
  footer { height: 100px; background: ${FOOTER_COLOR}; color: #fff; font: bold 40px system-ui;
           display: flex; align-items: center; justify-content: center }
</style></head>
<body>
<header>FIXED HEADER</header>
<main><div class="hero">100vh</div>
${sections}
</main>
<footer>END</footer>
</body></html>`;
}

/**
 * ものさし。CSS ピクセルの行ごとに、その行の番号を色にして持たせる
 * （赤が下位バイト、緑が上位バイト）。撮った画像から行を読み戻せば、
 * どの行が抜けたか、重なったか、順番が入れ替わったかが正確に分かる。
 * つなぎ合わせたタイルの継ぎ目は、こうして確かめる。
 */
export function rulerPage(rows) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip ruler (${rows} rows)</title>
<style>
  html, body { margin: 0 }
  canvas { display: block; width: 100%; height: ${rows}px; image-rendering: pixelated }
</style></head>
<body><canvas width="1" height="${rows}"></canvas>
<script>
  const context = document.querySelector('canvas').getContext('2d');
  const image = context.createImageData(1, ${rows});
  for (let y = 0; y < ${rows}; y++) {
    image.data[y * 4] = y & 255;
    image.data[y * 4 + 1] = (y >> 8) & 255;
    image.data[y * 4 + 2] = 128;
    image.data[y * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
</script>
</body></html>`;
}

export const BAR_COLOR = '#00695c';
export const STICKY_COLOR = '#6a1b9a';
export const REVEAL_COLOR = '#ef6c00';
export const CARD_COLOR = '#1565c0';

/**
 * 逆らってくるページ。なめらかなスクロール、スクロールのスナップ、
 * スクロールされてからはじめて JavaScript が貼りつけるヘッダー、
 * sticky のメニュー、スタイルがすべてアニメーションする下に固定されたバー、
 * スクロールで近づくとふわっと現れる内容、そして transform のかかった箱の
 * 中の「固定」されたカード（本当は固定ではないので、絵の中に残さねばならない）。
 */
export function trickyPage(footerHeight = 200) {
  const sections = Array.from({ length: 5 }, (_, i) =>
    `<section style="background:${SECTION_COLORS[i]}">${i + 1}</section>`).join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip tricky page</title>
<style>
  html { scroll-behavior: smooth; scroll-snap-type: y mandatory }
  html, body { margin: 0 }
  header { position: absolute; top: 0; left: 0; right: 0; height: 60px; z-index: 10; background: ${HEADER_COLOR} }
  header.pinned { position: fixed }
  main { padding-top: 60px }
  nav { position: sticky; top: 60px; height: 40px; z-index: 5; background: ${STICKY_COLOR} }
  section { height: 700px; scroll-snap-align: start; display: flex; align-items: center; justify-content: center;
            font: bold 120px system-ui }
  .reveal { height: 300px; background: ${REVEAL_COLOR}; opacity: 0; transition: opacity 2s }
  .reveal.seen { opacity: 1 }
  .box { height: 200px; transform: translateZ(0); background: #fff }
  .card { position: fixed; top: 50px; left: 0; width: 200px; height: 100px; background: ${CARD_COLOR} }
  .bar { position: fixed; bottom: 0; left: 0; right: 0; height: 50px; z-index: 10; background: ${BAR_COLOR};
         transition: all 3s }
  footer { height: ${footerHeight}px; background: ${FOOTER_COLOR} }
</style></head>
<body>
<header></header>
<main><nav></nav>
${sections}
<div class="reveal"></div>
<div class="box"><div class="card"></div></div>
</main>
<footer></footer>
<div class="bar"></div>
<script>
  const header = document.querySelector('header');
  addEventListener('scroll', () => header.classList.toggle('pinned', scrollY > 100));
  new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (entry.isIntersecting) entry.target.classList.add('seen');
  })).observe(document.querySelector('.reveal'));
</script>
</body></html>`;
}

/** 終わりに着くたびに、上限まで長くなっていくページ。 */
export function growingPage(steps) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip growing page</title>
<style>html, body { margin: 0 } div { height: 1000px }</style></head>
<body><div style="background:${SECTION_COLORS[0]}"></div><div style="background:${SECTION_COLORS[1]}"></div>
<script>
  let left = ${steps};
  addEventListener('scroll', () => {
    if (left <= 0 || scrollY + innerHeight < document.documentElement.scrollHeight - 50) return;
    left--;
    const block = document.createElement('div');
    block.style.background = '${SECTION_COLORS[2]}';
    document.body.append(block);
  });
</script>
</body></html>`;
}

export const PICTURE_COLOR = '#2e7d32';
export const PICTURE_FRAME_COLOR = '#ffffff';

/** 遅れて読み込む画像の中身。一色で塗った絵。 */
export function pictureSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" preserveAspectRatio="none">`
    + `<rect width="400" height="300" fill="${PICTURE_COLOR}"/></svg>`;
}

/**
 * スクロールして近づくまで画像を読み込まないページ。画像は、背の高い
 * 間隔をあけて並ぶ。画像が届くまでは、白い枠だけが見える。
 *
 * how が 'lazy' なら、ブラウザの loading="lazy" に任せる。'script' なら、
 * IntersectionObserver で窓に入ったのを見てから src を入れる（よくある
 * スクリプトのやり方）。画像は /picture.svg で、delay ミリ秒遅れて届く。
 * token はキャッシュを分けるためのもの。
 *
 * sized が false なら、画像に高さを指定しない（width・height の属性も、CSS の
 * 高さもない）。よくあるページと同じく、画像は届くまで高さが 0 になる。
 * 届くと 400 × 300 になり、枠にちょうど収まるので、ほかの位置は動かない。
 *
 * 間隔は、Chrome が loading="lazy" を先に読み始める距離（最大 2,500 px）より
 * 長くしてある。開いた時点では、どの画像も読み込まれていない。
 */
export function lazyImagesPage({ count = 4, gap = 4000, how = 'lazy', delay = 0, token = '', sized = true } = {}) {
  const source = (i) => `/picture.svg?delay=${delay}&i=${i}&token=${encodeURIComponent(token)}`;
  const size = sized ? ' width="400" height="300"' : ' class="unsized"';
  const picture = (i) => how === 'lazy'
    ? `<img loading="lazy" src="${source(i)}"${size} alt="">`
    : `<img data-src="${source(i)}"${size} alt="">`;
  const blocks = Array.from({ length: count }, (_, i) =>
    `<div class="gap" style="background:${SECTION_COLORS[i % SECTION_COLORS.length]}"></div>
<div class="frame">${picture(i)}</div>`).join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip lazy images (${how})</title>
<style>
  html, body { margin: 0 }
  .gap { height: ${gap}px }
  .frame { height: 300px; background: ${PICTURE_FRAME_COLOR} }
  img { display: block; width: 100%; height: 300px }
  img.unsized { width: 400px; height: auto }
  footer { height: 100px; background: ${FOOTER_COLOR} }
</style></head>
<body>
${blocks}
<footer></footer>
<script>
  const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.src = entry.target.dataset.src;
    observer.unobserve(entry.target);
  }));
  document.querySelectorAll('img[data-src]').forEach((image) => observer.observe(image));
</script>
</body></html>`;
}

/**
 * 白と黒のものさし。CSS ピクセル 4 本ぶんの帯ごとに、その番号を棒で持たせる。
 * 動画は白と黒を正確に保つので、動画から取った画面の継ぎ目は、こうして確かめる。
 * 20 本の棒のうち最初の 2 本は、いつも白と黒で、コマを見分ける印が描かれる
 * 位置にある。
 */
export function barsPage(bands) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Clip bars (${bands} bands)</title>
<style>
  html, body { margin: 0 }
  canvas { display: block; width: 100%; height: ${bands * 4}px; image-rendering: pixelated }
</style></head>
<body><canvas width="20" height="${bands}"></canvas>
<script>
  const context = document.querySelector('canvas').getContext('2d');
  const image = context.createImageData(20, ${bands});
  for (let band = 0; band < ${bands}; band++) {
    const bars = [1, 0, ...Array.from({ length: 16 }, (_, i) => (band >> (15 - i)) & 1), 0, 1];
    bars.forEach((light, i) => image.data.set([light * 255, light * 255, light * 255, 255], (band * 20 + i) * 4));
  }
  context.putImageData(image, 0, 0);
</script>
</body></html>`;
}
