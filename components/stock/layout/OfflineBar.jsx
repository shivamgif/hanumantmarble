'use client';

import { useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';

function subscribe(onChange) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** Says so the moment the connection drops, not when a save fails. */
export default function OfflineBar({ language }) {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <p role="status" className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-900 print:hidden dark:bg-amber-950 dark:text-amber-200">
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      {language === 'hi' ? 'आप ऑफ़लाइन हैं। इंटरनेट आने पर ही सेव होगा।' : "You're offline. Saving will work once you're back online."}
    </p>
  );
}
