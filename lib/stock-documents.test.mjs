import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDataUrl, documentUrl, documentUrlSql, fileHeaders } from './stock-documents.mjs';

test('a stored file comes back byte for byte', () => {
  const bytes = Buffer.from([0, 255, 37, 80, 68, 70, 10, 13]);
  assert.deepEqual(decodeDataUrl(`data:application/pdf;base64,${bytes.toString('base64')}`), { type: 'application/pdf', bytes });
  assert.equal(decodeDataUrl('data:text/plain;charset=utf-8;base64,aGk=').bytes.toString(), 'hi');
  for (const bad of [null, '', 'https://example.com/a.jpg', 'data:text/html,<b>', 'data:a\r\nb/c;base64,aGk=']) assert.equal(decodeDataUrl(bad), null);
});

test('only photos and PDFs open in the browser', () => {
  const opens = (type) => fileHeaders(type, 'x')['Content-Disposition'].startsWith('inline');
  assert.deepEqual(['image/jpeg', 'image/heic', 'application/pdf'].map(opens), [true, true, true]);
  assert.deepEqual(['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/octet-stream'].map(opens), [false, false, false, false]);
});

test('any file name is safe in the header', () => {
  const header = fileHeaders('image/png', `बिल "1"; it's\r\nX: y.png`)['Content-Disposition'];
  assert.match(header, /^inline; filename\*=UTF-8''[\w.%~!-]+$/);
  assert.match(fileHeaders('image/png', null)['Content-Disposition'], /document$/);
});

test('the SQL link is the same link', () => {
  assert.equal(documentUrl(47), '/api/stock/documents/47');
  assert.equal(documentUrlSql, "'/api/stock/documents/' || id AS file_url");
});
