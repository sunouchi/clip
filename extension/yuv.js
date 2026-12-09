/**
 * ページの動画のコマを、ページ本来の色に戻す。
 *
 * 動画は、明るさを 1 ピクセルごとに持つが、色は 2 × 2 ピクセルに 1 つしか
 * 持たない。しかもどちらも、RGB より段階が少ない。そのまま戻すと、ベタ塗りの
 * 色が 1〜2 段ずれる。だがページが使うベタ塗りの色は少なく、何度も出てくる。
 * しかも一部の画面は、動画から取るだけでなく正確にも撮ってある。この 2 つを
 * 比べれば、動画のどの色が正確などの色にあたるかが分かる。
 *
 * 戻せないのは、色のついた文字の縁と、写真の細かい色のざらつきだ。
 * 縁では、動画が隣のピクセルの色を混ぜてしまっている。
 *
 * コマは { data, layout, format, width, height } の形で、VideoFrame.copyTo() が
 * 出す形のまま、I420 か NV12 で入る。
 */
class Palette {
  /** 動画の色（Y、U、V を 1 つの数にしたもの）から、メモリ順の RGBA への対応。分からなければ 0。 */
  #colors = new Uint32Array(1 << 24);

  /**
   * 正確にも撮り、動画からも取った画面から学ぶ。`image` は撮った画像
   * （ImageData）で、その最初の行が、コマの `firstRow` 行目にあたる。
   */
  learn(frame, image, firstRow) {
    const { width, height } = image;
    const pixels = new Uint32Array(image.data.buffer, image.data.byteOffset, width * height);
    const { y: lumaAt, u: uAt, v: vAt } = planes(frame);
    const { data } = frame;

    const votes = new Map(); // 動画の色 -> （正確な色 -> 出た回数）の Map
    for (let row = 4; row < height - 5; row += 2) {
      for (let x = 4; x < width - 5; x += 2) {
        const i = row * width + x;
        const color = pixels[i];
        if (!isFlat(pixels, i, width, color)) continue;
        const y = firstRow + row;
        const key = (data[lumaAt(x, y)] << 16) | (data[uAt(x, y)] << 8) | data[vAt(x, y)];
        let seen = votes.get(key);
        if (!seen) votes.set(key, (seen = new Map()));
        seen.set(color, (seen.get(color) ?? 0) + 1);
      }
    }
    for (const [key, seen] of votes) {
      const [color, count] = [...seen].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
      // 2 つはほぼ同じ色のはずだ。違うなら、その間にページが変わっている。
      if (count >= 4 && isClose(color, convert(key >> 16, (key >> 8) & 255, key & 255))) {
        this.#colors[key] = color;
      }
    }
  }

  /** コマの `from` 行から `end` 行までを、幅 `width` ピクセルの ImageData にして返す。 */
  develop(frame, from, end, width) {
    const { data } = frame;
    const { y: lumaAt, u: uAt, v: vAt, step } = planes(frame);
    const colors = this.#colors;
    const out = new Uint32Array(width * (end - from));
    let o = 0;
    for (let row = from; row < end; row++) {
      const luma = lumaAt(0, row);
      const uRow = uAt(0, row);
      const vRow = vAt(0, row);
      for (let x = 0; x < width; x++) {
        const c = (x >> 1) * step;
        const y = data[luma + x];
        const u = data[uRow + c];
        const v = data[vRow + c];
        out[o++] = colors[(y << 16) | (u << 8) | v] || convert(y, u, v);
      }
    }
    return new ImageData(new Uint8ClampedArray(out.buffer), width, end - from);
  }
}

/** あるピクセルの値が、コマのデータのどこにあるか。 */
function planes({ layout, format }) {
  const [Y, U, V] = layout;
  if (format === 'NV12') {
    return {
      step: 2,
      y: (x, y) => Y.offset + y * Y.stride + x,
      u: (x, y) => U.offset + (y >> 1) * U.stride + (x >> 1) * 2,
      v: (x, y) => U.offset + (y >> 1) * U.stride + (x >> 1) * 2 + 1,
    };
  }
  return {
    step: 1,
    y: (x, y) => Y.offset + y * Y.stride + x,
    u: (x, y) => U.offset + (y >> 1) * U.stride + (x >> 1),
    v: (x, y) => V.offset + (y >> 1) * V.stride + (x >> 1),
  };
}

/** BT.709、リミテッドレンジから、メモリ順（リトルエンディアン）の RGBA へ。 */
function convert(y, u, v) {
  const c = 76309 * (y - 16) + 32768;
  const d = u - 128;
  const e = v - 128;
  const r = byte((c + 117489 * e) >> 16);
  const g = byte((c - 13975 * d - 34925 * e) >> 16);
  const b = byte((c + 138438 * d) >> 16);
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

function byte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** そのピクセルが、ぼやけた縁から離れた、1 色のかたまりの中にあるか。 */
function isFlat(pixels, i, width, color) {
  const up = i - 4 * width;
  const down = i + 5 * width;
  return pixels[i - 4] === color && pixels[i + 5] === color
    && pixels[up] === color && pixels[down] === color
    && pixels[up - 4] === color && pixels[up + 5] === color
    && pixels[down - 4] === color && pixels[down + 5] === color
    && pixels[i + 1] === color && pixels[i + width] === color;
}

function isClose(a, b) {
  for (let shift = 0; shift < 24; shift += 8) {
    if (Math.abs(((a >>> shift) & 255) - ((b >>> shift) & 255)) > 12) return false;
  }
  return true;
}

globalThis.Palette = Palette;
