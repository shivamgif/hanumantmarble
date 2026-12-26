// The invoice as a PDF file, made in the browser from the same paper that prints.
// ponytail: each page is a picture (text cannot be selected or searched); a real
// text PDF needs the whole layout written a second time. Do that if anyone asks.

const PAGE = { width: 595.28, height: 841.89 }; // A4 in points
const A4_RATIO = PAGE.height / PAGE.width;

/**
 * Where a long sheet is cut: [from, to] strips no taller than `page`, each cut
 * at the last of `breaks` (row edges) that fits. One row taller than a page is
 * cut straight through rather than lost.
 */
export function pageStrips(total, page, breaks) {
  const strips = [];
  let from = 0;
  // Half a pixel of rounding never earns a page of its own.
  while (total - from > page + 0.5) {
    const to = Math.max(...breaks.filter((y) => y > from + 1 && y <= from + page), 0) || from + page;
    strips.push([from, to]);
    from = to;
  }
  return [...strips, [from, total]];
}

/** A PDF of full-width JPEGs, one per A4 page, each `margin` points from the top. */
export function jpegPdf(images, margin = 0) {
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const add = (chunk) => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (...chunks) => {
    offsets.push(length);
    add(`${offsets.length} 0 obj\n`);
    chunks.forEach(add);
    add('\nendobj\n');
  };

  add('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  // Each page is three objects from number 3 on: the page, its drawing, its picture.
  object(`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  images.forEach(({ jpeg, width, height }, i) => {
    const first = 3 + i * 3;
    const drawn = (PAGE.width * height) / width;
    const draw = `q ${PAGE.width} 0 0 ${drawn.toFixed(2)} 0 ${(PAGE.height - margin - drawn).toFixed(2)} cm /P Do Q`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Contents ${first + 1} 0 R /Resources << /XObject << /P ${first + 2} 0 R >> >> >>`);
    object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      '\nendstream'
    );
  });
  const xref = length;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const pdf = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { pdf.set(part, at); at += part.length; }
  return pdf;
}

/** "HM/26-27/0042" → "HM-26-27-0042.pdf". */
export const pdfName = (number) => `${String(number || 'Invoice').replace(/[\\/:*?"<>|]+/g, '-')}.pdf`;

/** `paper`: the sheet's element (components/paper.js), laid out at full A4 width. → File */
export async function paperPdf(paper, number) {
  const { default: html2canvas } = await import('html2canvas-pro');
  await document.fonts.ready;
  await Promise.all([...paper.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));

  const box = paper.getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(paper).paddingTop);
  const top = box.top + margin;
  // Never right under a table's heading: a first row's own edge is not a place to cut.
  const breaks = [...paper.querySelectorAll('tbody tr:not(:first-child), .break-inside-avoid')]
    .filter((el) => !el.parentElement.closest('.break-inside-avoid'))
    .flatMap((el) => { const r = el.getBoundingClientRect(); return [r.top - top, r.bottom - top]; });

  const images = [];
  // One strip at a time: a phone refuses a canvas as tall as a long invoice.
  for (const [from, to] of pageStrips(box.height - 2 * margin, box.width * A4_RATIO - 2 * margin, breaks)) {
    const canvas = await html2canvas(paper, {
      scale: 3, // about 290 dpi: small print stays sharp and the e-invoice QR scans
      backgroundColor: '#ffffff',
      logging: false,
      y: margin + from,
      width: box.width,
      height: to - from,
      // Only the sheet is copied, not the whole screen (long lists) behind it.
      ignoreElements: (el) => document.body.contains(el) && !el.contains(paper) && !paper.contains(el),
    });
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
    if (!blob) throw new Error('The PDF could not be made.');
    images.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
    canvas.width = 0; // frees the memory now; iPhones count it until collected
  }
  return new File([jpegPdf(images, (margin * PAGE.width) / box.width)], pdfName(number), { type: 'application/pdf' });
}
