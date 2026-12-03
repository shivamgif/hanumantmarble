'use client';

import { useEffect } from 'react';

// The root layout itself crashed, so none of the app's styles are here.
export default function GlobalError({ error, retry }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', display: 'grid', placeItems: 'center', minHeight: '100vh', margin: 0, colorScheme: 'light dark' }}>
        <title>Something went wrong</title>
        <main style={{ textAlign: 'center', padding: 24 }}>
          <h1 style={{ fontSize: 18 }}>Something went wrong</h1>
          <p>Everything already saved is safe.</p>
          <button type="button" onClick={() => retry()} style={{ padding: '10px 20px', fontSize: 15 }}>Try again</button>
        </main>
      </body>
    </html>
  );
}
