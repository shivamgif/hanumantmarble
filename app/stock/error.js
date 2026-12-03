'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/contexts/LanguageContext';
import { CLASSES, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from './lib/stock-utils';

// A page that crashed, inside the shell: the sidebar and search still work.
export default function StockError({ error, retry }) {
  const hi = useLanguage().language === 'hi';
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className={CLASSES.contentWrap}>
      <div role="alert" className="mx-auto mt-12 max-w-md rounded-lg border border-border bg-card p-6 text-center shadow-card">
        <h1 className="text-base font-semibold text-foreground">{hi ? 'यह पेज नहीं खुल पाया' : 'This page could not open'}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {hi ? 'जो सेव हो चुका है वह सुरक्षित है। दोबारा कोशिश करें।' : 'Everything already saved is safe. Try again.'}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <button type="button" onClick={() => retry()} className={PILL_PRIMARY_BUTTON_CLASS}>{hi ? 'दोबारा कोशिश करें' : 'Try again'}</button>
          <Link href="/stock" className={PILL_BUTTON_CLASS}>{hi ? 'डैशबोर्ड' : 'Dashboard'}</Link>
        </div>
        {error?.digest ? <p className="mt-4 text-xs text-muted-foreground">{error.digest}</p> : null}
      </div>
    </div>
  );
}
