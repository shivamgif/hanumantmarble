'use client';

import dynamic from 'next/dynamic';

// Liquid Glass UI, https://github.com/bilalgursen/liquid-glass (MIT, LICENSE here),
// commit eb79ea775ff7f099145a2731c4468dc756337fbf. The .ts/.tsx files beside this
// one are its own, unchanged: tune through props, and update by copying them again.
// Loaded after the page is up. Until then, and without WebGL2 or with reduced
// motion, the controls keep their CSS look (styles/globals.css).

// The kit keeps its glass up for 0.9 s after it has landed, for a light to fade; on
// tabs people tap all day that reads as lag. Same motion, sooner done.
const engine = () => import('./engine').then(({ SPRINGS, GLOW_BRIEF, LIGHT }) => {
  Object.assign(SPRINGS.slide, { omega: 20, zeta: 0.88 });
  Object.assign(SPRINGS.press, { omega: 36, zeta: 0.85 });
  Object.assign(GLOW_BRIEF, { hold: 0.02, fadeSpeed: 40 });
  LIGHT.fade = 0.18;
});

/** The lens that slides between options with role="tab" or role="radio". */
export const GlassLens = dynamic(() => Promise.all([import('./glass-lens'), engine()]).then(([m]) => m.GlassLens), { ssr: false });
/** Standing glass: the first child of a [data-glass-host]. */
export const GlassLayer = dynamic(() => import('./glass-layer').then((m) => m.GlassLayer), { ssr: false });

// A pane that holds text: bends the page at its rim only, frosted and tinted
// enough to read over anything. The kit's own card look, with more tint.
const PANE_OPTICS = {
  bendMode: 'radial', bendDepth: 0.7, bendCurve: 12, dispersion: 0, saturation: 1.5,
  light: 0, cursorLight: false, shadow: 0, borderColor: '#ffffff', borderAlpha: 0.9,
  dark: { tint: 0.72, tintColor: '#1e293b', borderColor: '#ffffff', borderAlpha: 0.3 },
};
export const GlassPane = (props) => <GlassLayer swell={false} tint={0.78} blur={5} optics={PANE_OPTICS} {...props} />;

// The phone bar has the page moving behind it and one short word per icon, so it
// can show far more glass than a menu: less tint, a wider bend, light on its rim.
const BAR_OPTICS = {
  ...PANE_OPTICS, bendDepth: 1, bendCurve: 7, saturation: 1.8, light: 0.5,
  dark: { ...PANE_OPTICS.dark, tint: 0.5 },
};
export const GlassBar = () => <GlassPane tint={0.5} blur={4} optics={BAR_OPTICS} />;

/** The same for menus that open on a click. The storefront shares those menus and keeps its own look. */
export const MenuGlass = () => (document.body.classList.contains('stock-scope') ? <GlassPane /> : null);
