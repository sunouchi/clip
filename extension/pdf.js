/**
 * Writes a PDF of a captured page: the image exactly as it was captured,
 * cut into pages no taller than PDF readers allow.
 *
 * Chrome can print a page to PDF itself (Page.printToPDF), with text that can
 * be selected. But that needs chrome.debugger, which puts a "started debugging
 * this browser" bar on every capture (see background.js), and it lays the
 * page out for print, which can look quite different from the screen. So the
 * PDF shows the page as it was on screen, and its text cannot be selected.
 *
 * The pixels are kept losslessly: each row as its difference from the row
 * above (PNG's "Up" filter), compressed with zlib, which PDF reads as is.
 */

/** Points (1/72 inch) per CSS pixel (1/96 inch). */
const PDF_POINTS_PER_CSS_PX = 0.75;

/** Acrobat and others do not open pages longer than 200 inches. */
const PDF_MAX_PAGE_POINTS = 14400;

/** How many rows of the image to read from the canvas at a time. */
const PDF_STRIP_ROWS = 256;

/** Makes a PDF of what is on a canvas. `scale` is image pixels per CSS pixel. */
async function canvasToPdf(canvas, { scale, title }) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  const pixels = await compressPixels(width, height, (top, rows) => context.getImageData(0, top, width, rows).data);
  return makePdf({ width, height, scale, title }, pixels);
}

/**
 * Compresses an image for PDF. `readRows(top, rows)` returns those rows as
 * RGBA; alpha is dropped. Returns a Blob of zlib data.
 */
async function compressPixels(width, height, readRows) {
  const stream = new CompressionStream('deflate'); // zlib, which is what FlateDecode reads
  const writer = stream.writable.getWriter();
  const chunks = [];
  const reading = (async () => {
    const reader = stream.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      chunks.push(value);
    }
  })();

  const rowBytes = 1 + width * 3;
  const above = new Uint8Array(width * 3); // the row above the first one is black
  for (let top = 0; top < height; top += PDF_STRIP_ROWS) {
    const rows = Math.min(PDF_STRIP_ROWS, height - top);
    const rgba = readRows(top, rows);
    const out = new Uint8Array(rows * rowBytes);
    for (let r = 0, o = 0; r < rows; r++) {
      out[o++] = 2; // PNG's "Up" filter
      for (let x = 0, i = r * width * 4, j = 0; x < width; x++, i += 4) {
        for (let c = 0; c < 3; c++, j++) {
          const value = rgba[i + c];
          out[o++] = value - above[j]; // wraps around, as the filter wants
          above[j] = value;
        }
      }
    }
    await writer.write(out);
  }
  await writer.close();
  await reading;
  return new Blob(chunks);
}

/**
 * Puts a compressed image (see compressPixels) into a PDF, as wide as the page
 * was in CSS pixels. A page too long for one PDF page is cut into equal ones.
 */
function makePdf({ width, height, scale, title }, pixels) {
  const pageWidth = (width / scale) * PDF_POINTS_PER_CSS_PX;
  const imageHeight = (height / scale) * PDF_POINTS_PER_CSS_PX;
  const heights = pdfPageHeights(imageHeight);

  // 1 the catalog, 2 the page tree, 3 the information, 4 the image, then a
  // page and its contents for each page.
  const pageIds = heights.map((_, i) => 5 + i * 2);
  const pdf = new PdfWriter();
  pdf.object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  pdf.object(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  pdf.object(3, `<< ${title ? `/Title ${pdfText(title)} ` : ''}/Producer (Clip) >>`);
  pdf.stream(4, [
    '/Type /XObject /Subtype /Image',
    `/Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`,
    `/Filter /FlateDecode /DecodeParms << /Predictor 12 /Colors 3 /BitsPerComponent 8 /Columns ${width} >>`,
  ].join(' '), pixels);

  // Every page shows the same image, moved up so that its own part is on it.
  let top = 0;
  heights.forEach((pageHeight, i) => {
    const id = pageIds[i];
    pdf.object(id, [
      '<< /Type /Page /Parent 2 0 R',
      `/MediaBox [0 0 ${pdfNumber(pageWidth)} ${pdfNumber(pageHeight)}]`,
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents ${id + 1} 0 R >>`,
    ].join(' '));
    const bottom = pageHeight + top - imageHeight;
    pdf.stream(id + 1, '', `q ${pdfNumber(pageWidth)} 0 0 ${pdfNumber(imageHeight)} 0 ${pdfNumber(bottom)} cm /Im0 Do Q`);
    top += pageHeight;
  });
  return pdf.finish({ root: 1, info: 3 });
}

/** Cuts a height, in points, into as few equal pages as PDF readers allow. */
function pdfPageHeights(height) {
  const count = Math.max(1, Math.ceil(height / PDF_MAX_PAGE_POINTS - 1e-9));
  return Array.from({ length: count }, () => height / count);
}

/** A name to save the PDF under: the page's title and the time, without characters file systems refuse. */
function pdfFileName(title, date) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}.${pad(date.getMinutes())}.${pad(date.getSeconds())}`;
  const cleaned = [...String(title ?? '')]
    .map((character) => (isUnsafeInFileName(character.codePointAt(0)) ? ' ' : character))
    .join('')
    .replace(/\s+/g, ' ');
  const name = [...cleaned].slice(0, 80).join('').replace(/^[\s.]+|[\s.]+$/g, '');
  return `${name || 'Clip'} ${day} ${time}.pdf`;
}

/** Characters that some file system refuses, and invisible ones that turn text around. */
function isUnsafeInFileName(code) {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f)
    || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
    || '"*/:<>?\\|~'.includes(String.fromCodePoint(code));
}

/** A PDF text string that can hold any text: UTF-16, as hex. */
function pdfText(text) {
  let hex = '<FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `${hex}>`;
}

/** A number as PDF writes it: no exponent, at most three decimals. */
function pdfNumber(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

/** Writes PDF objects one after another and keeps track of where each one starts. */
class PdfWriter {
  #parts = [];
  #length = 0;
  #offsets = [];

  constructor() {
    this.#add('%PDF-1.4\n');
    this.#add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // says the file is binary
  }

  object(id, body) {
    this.#offsets[id] = this.#length;
    this.#add(`${id} 0 obj\n${body}\nendobj\n`);
  }

  /** An object with data, a string or a Blob. */
  stream(id, dictionary, data) {
    const length = typeof data === 'string' ? data.length : data.size;
    this.#offsets[id] = this.#length;
    this.#add(`${id} 0 obj\n<< ${dictionary ? `${dictionary} ` : ''}/Length ${length} >>\nstream\n`);
    this.#add(data);
    this.#add('\nendstream\nendobj\n');
  }

  finish({ root, info }) {
    const start = this.#length;
    const size = this.#offsets.length;
    let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
    for (let id = 1; id < size; id++) xref += `${String(this.#offsets[id]).padStart(10, '0')} 00000 n \n`;
    this.#add(xref);
    this.#add(`trailer\n<< /Size ${size} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(this.#parts, { type: 'application/pdf' });
  }

  #add(part) {
    if (typeof part === 'string') part = new TextEncoder().encode(part); // only ever ASCII
    this.#parts.push(part);
    this.#length += typeof part.size === 'number' ? part.size : part.byteLength;
  }
}
