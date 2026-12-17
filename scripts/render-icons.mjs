// design/ の SVG から、extension/icons/ の PNG（16・32・48・128 ピクセル）を書き出す。
// 16 と 32 は、ピクセルの格子に合わせた icon-small.svg から、48 と 128 は icon.svg から描く。
//
//   npm run icons          PNG を書き出す
//   npm run icons:check    PNG が SVG と同じ絵かだけを確かめる（書き換えない）
//
// 描くのは、テストと同じ Playwright の Chromium。

import { chromium } from 'playwright';
import fs from 'node:fs';

const ICONS = [
  { size: 16, source: 'design/icon-small.svg' },
  { size: 32, source: 'design/icon-small.svg' },
  { size: 48, source: 'design/icon.svg' },
  { size: 128, source: 'design/icon.svg' },
];

/** 色の差が、255 段階のうちこれ以下なら、同じ絵とみなす。 */
const TOLERANCE = 2;

const url = (path) => new URL(`../${path}`, import.meta.url);
const check = process.argv.includes('--check');

const browser = await chromium.launch();
let stale = 0;
try {
  const page = await browser.newPage();
  for (const { size, source } of ICONS) {
    // 大きさを SVG に書き込み、その大きさで描かせる（引き伸ばしでぼやけないように）。
    const svg = fs.readFileSync(url(source), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `);
    const target = `extension/icons/${size}.png`;
    const current = fs.existsSync(url(target)) ? fs.readFileSync(url(target)).toString('base64') : null;

    const { png, difference } = await page.evaluate(async ({ svg, size, current }) => {
      const load = async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return image;
      };
      const draw = (image) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0, size, size);
        return { canvas, pixels: context.getImageData(0, 0, size, size).data };
      };
      const rendered = draw(await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`));
      let difference = null;
      if (current) {
        const image = await load(`data:image/png;base64,${current}`);
        if (image.naturalWidth === size && image.naturalHeight === size) {
          const { pixels } = draw(image);
          difference = 0;
          for (let i = 0; i < pixels.length; i++) {
            difference = Math.max(difference, Math.abs(pixels[i] - rendered.pixels[i]));
          }
        }
      }
      return { png: rendered.canvas.toDataURL('image/png').split(',')[1], difference };
    }, { svg, size, current });

    const same = difference !== null && difference <= TOLERANCE;
    if (check) {
      if (!same) {
        stale++;
        console.log(`${target} は ${source} と違う絵です（色の差 ${difference ?? '大きさが違うか、ファイルが無い'}）`);
      }
    } else if (same) {
      console.log(`${target} は、もう ${source} と同じ絵です`);
    } else {
      fs.writeFileSync(url(target), Buffer.from(png, 'base64'));
      console.log(`${target} を ${source} から書き出しました`);
    }
  }
} finally {
  await browser.close();
}

if (stale) {
  console.log('npm run icons で書き出し直してください');
  process.exitCode = 1;
}
