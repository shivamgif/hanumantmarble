'use client';

import { useLanguage } from '@/contexts/LanguageContext';
import { plainError } from '@/lib/plain-error.mjs';
import { ERROR_BOX_CLASS } from '../lib/stock-utils';

const reload = () => window.location.reload();

/** Something failed to load: what happened, and one press to try again. */
export function ErrorBox({ error, onRetry = reload }) {
  const { language } = useLanguage();
  return (
    <div role="alert" className={`${ERROR_BOX_CLASS} flex flex-wrap items-center justify-between gap-2`}>
      <span>{plainError(error, language)}</span>
      <button type="button" onClick={onRetry} className="rounded-lg font-semibold text-foreground underline-offset-4 hover:underline focus-ring">
        {language === 'hi' ? 'फिर कोशिश करें' : 'Try again'}
      </button>
    </div>
  );
}
