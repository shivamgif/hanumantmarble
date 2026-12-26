'use client';

import { useEffect, useRef, useState } from 'react';

// 210 mm at the CSS 96 dpi.
const A4_PX = 793.7;

// The printed sheet's margin, in the sheet itself: the browser's own can be
// switched off in the print window ("Margins: None"), and the printer then cuts
// the edges off. Chrome and Firefox repeat the padding on every page; Safari
// does not, but it always obeys the @page margin.
const PRINT_MARGIN = `
@supports (box-decoration-break: clone) {
  @page { size: A4; margin: 0; }
  @media print { article.paper { padding: 8mm; box-decoration-break: clone; } }
}
@supports not (box-decoration-break: clone) {
  @page { size: A4; margin: 8mm; }
  /* Safari also cuts the last pixel of a full-width border, and never repeats a table's heading. */
  @media print {
    article.paper { padding: 0; width: calc(100% - 1px); margin: 0; }
    article.paper .keep-in-safari { break-inside: avoid; }
  }
}`;

/**
 * A printable A4 sheet (invoice, note, ledger). Laid out at true A4 width on
 * every screen and zoomed down to fit a narrow one, like a PDF preview, so a
 * phone shows the same page instead of a nine-column table squeezed until it
 * wraps. Print ignores the zoom and fills the page.
 */
export function Paper({ className = '', children }) {
  const ref = useRef(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return undefined;
    const observer = new ResizeObserver(([entry]) => setZoom(Math.min(1, entry.contentRect.width / A4_PX)));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  return (
    <article
      ref={ref}
      style={{ zoom }}
      className={`paper mx-auto w-[210mm] max-w-none bg-white p-6 shadow-sm print:w-full print:shadow-none print:![zoom:1] ${className}`}
    >
      <style>{PRINT_MARGIN}</style>
      {children}
    </article>
  );
}
