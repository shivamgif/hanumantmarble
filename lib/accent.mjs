// A company's accent colour (tenants.settings.accent), picked in
// Settings → Company from these presets only, so nobody can choose a shade that
// makes buttons or links unreadable. Channel triplets for rgb(var(--primary)).
// Dark mode lifts most hues one step so accent text stays legible on the
// slate cards. Text on the accent is white or dark ink, whichever reads better (onAccent).
export const ACCENTS = {
  saffron: { label: 'Saffron', light: '224 122 0', dark: '224 122 0' },
  blue: { label: 'Blue', light: '37 99 235', dark: '59 130 246' },
  indigo: { label: 'Indigo', light: '79 70 229', dark: '99 102 241' },
  teal: { label: 'Teal', light: '13 148 136', dark: '13 148 136' },
  emerald: { label: 'Emerald', light: '5 150 105', dark: '5 150 105' },
  rose: { label: 'Rose', light: '225 29 72', dark: '244 63 94' },
  violet: { label: 'Violet', light: '124 58 237', dark: '139 92 246' },
  // Dark mode: a light fill with ink text. Mid-grey on slate cards read as a disabled button.
  slate: { label: 'Slate', light: '51 65 85', dark: '203 213 225' },
};

export const DEFAULT_ACCENT = 'saffron';

const WHITE = '255 255 255';
const INK = '15 23 42'; // --foreground
const luminance = (triplet) => {
  const [r, g, b] = triplet.split(' ').map((n) => Number(n) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two channel triplets. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** The text colour for a button filled with `accent`. */
export const onAccent = (accent) => (contrast(WHITE, accent) >= contrast(INK, accent) ? WHITE : INK);

/**
 * The accent as text, links and icons: as a fill it can be too light to read
 * (saffron is 3:1 on white), so it is nudged toward black, or white in dark
 * mode, until it passes 4.5:1 on --muted, the hardest surface it sits on.
 */
export function accentText(accent, onDark = false) {
  const surface = onDark ? '38 50 70' : '225 230 238';
  const end = onDark ? 255 : 0;
  for (let mix = 0; ; mix += 0.02) {
    const shade = accent.split(' ').map((n) => Math.round(Number(n) + (end - n) * mix)).join(' ');
    if (contrast(shade, surface) >= 4.5) return shade;
  }
}

export function accentOf(key) {
  return Object.hasOwn(ACCENTS, key) ? key : DEFAULT_ACCENT;
}
