import { NextResponse } from 'next/server';
import { DOCUMENT_VIEW_ROLES, getStockContext, hasAnyStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { decodeDataUrl, fileHeaders } from '@/lib/stock-documents.mjs';

/** One uploaded file, as the file itself. Same readers as the documents list. */
export const GET = stockRoute(async function GET(request, { params }) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, DOCUMENT_VIEW_ROLES)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const id = Number((await params).id);
  const [row] = Number.isSafeInteger(id) ? await sql('SELECT file_name, file_url FROM stock_documents WHERE id = $1', [id]) : [];
  const file = decodeDataUrl(row?.file_url);
  if (!file) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  return new Response(file.bytes, { headers: fileHeaders(file.type, row.file_name) });
});
