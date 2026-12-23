// Uploaded documents are kept in the database as data: URLs. Lists send a link
// (documentUrlSql) and the browser loads each file from it, so a list stays
// small and a file is cached. Pure; tested by lib/stock-documents.test.mjs.

export const documentUrl = (id) => `/api/stock/documents/${id}`;
/** The same link as an SQL expression, in place of the stored file. */
export const documentUrlSql = `'${documentUrl('')}' || id AS file_url`;

/** A stored data: URL → { type, bytes }, or null when it is not one. */
export function decodeDataUrl(url) {
  const [, type] = /^data:([\w.+-]+\/[\w.+-]+)[^,]*;base64,/.exec(url ?? '') ?? [];
  return type ? { type: type.toLowerCase(), bytes: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64') } : null;
}

/**
 * Photos and PDFs open in the browser. Anything else is downloaded: an uploaded
 * HTML or SVG opened on this site could run its scripts as the person viewing it.
 */
export function fileHeaders(type, name) {
  const opens = type === 'application/pdf' || (type.startsWith('image/') && !type.startsWith('image/svg'));
  const filename = encodeURIComponent(name || 'document').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    'Content-Type': type,
    'Content-Disposition': `${opens ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
    'X-Content-Type-Options': 'nosniff',
    // A document's file never changes; a day keeps a deleted one from lingering.
    'Cache-Control': 'private, max-age=86400',
  };
}
