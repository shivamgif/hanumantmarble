// Browser, network and server errors as people see them: what happened, then
// what to do. Anything not listed here was already written for people.
const PLAIN = [
  // The browser's own words for "no connection": Chrome, Safari, Firefox.
  [/failed to fetch|load failed|networkerror|network request failed/i, {
    en: "Can't reach the server. Check your internet and try again.",
    hi: 'सर्वर से संपर्क नहीं हो पा रहा। इंटरनेट जाँचें और फिर कोशिश करें।',
  }],
  [/^unauthorized$/i, {
    en: "You've been signed out. Reload the page and sign in again.",
    hi: 'आप साइन आउट हो गए हैं। पेज रीलोड करें और फिर साइन इन करें।',
  }],
  [/^forbidden$/i, {
    en: "Your role can't do this. Ask a manager.",
    hi: 'आपकी भूमिका में यह अनुमति नहीं है। मैनेजर से पूछें।',
  }],
  [/race condition/i, {
    en: 'Someone else just changed this stock. Reload the page and try again.',
    hi: 'यह स्टॉक अभी किसी और ने बदला है। पेज रीलोड करें और फिर कोशिश करें।',
  }],
  // The database is asleep, or a gateway answered with a web page instead of data.
  [/^database not configured|^fetch failed$|^request failed$|unexpected token|unexpected end of json|not valid json|did not match the expected pattern/i, {
    en: 'The server is not answering. Try again in a minute.',
    hi: 'सर्वर जवाब नहीं दे रहा। एक मिनट में फिर कोशिश करें।',
  }],
];

export function plainError(message, language = 'en') {
  const text = String(message ?? '');
  const match = PLAIN.find(([pattern]) => pattern.test(text));
  return match ? match[1][language] || match[1].en : text;
}
