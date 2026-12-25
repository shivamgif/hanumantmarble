// Run: node lib/invoice-pdf.test.mjs
import assert from 'node:assert/strict';
import { jpegPdf, pageStrips, pdfName } from './invoice-pdf.mjs';

// One page when it fits; otherwise cut at the last row edge that fits, nothing lost.
assert.deepEqual(pageStrips(900, 1000, [100, 800]), [[0, 900]]);
assert.deepEqual(pageStrips(1000.4, 1000, [500]), [[0, 1000.4]]);
assert.deepEqual(pageStrips(2300, 1000, [400, 950, 1010, 1900, 2100]), [[0, 950], [950, 1900], [1900, 2300]]);
// A row taller than a page is cut through, and never loops.
assert.deepEqual(pageStrips(2500, 1000, [50]), [[0, 50], [50, 1050], [1050, 2050], [2050, 2500]]);

assert.equal(pdfName('HM/26-27/0042'), 'HM-26-27-0042.pdf');
assert.equal(pdfName(''), 'Invoice.pdf');

// Every cross-reference offset points at its object, and startxref at the table.
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const pdf = Buffer.from(jpegPdf([{ jpeg, width: 10, height: 14 }, { jpeg, width: 10, height: 5 }], 18));
const text = pdf.toString('latin1');
const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
assert.equal(offsets.length, 8);
offsets.forEach((at, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, at), `object ${i + 1}`));
assert.ok(text.startsWith('xref', Number(text.match(/startxref\n(\d+)/)[1])));
assert.match(text, /\/Count 2 \/Kids \[3 0 R 6 0 R\]/);

console.log('invoice-pdf ok');
