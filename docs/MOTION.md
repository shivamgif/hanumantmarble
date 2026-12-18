# Motion

Short, interruptible motion. It confirms what happened and gets out of the way.
It uses CSS transitions, SVG strokes and the Web Animations API, with no
animation library. Everything uses one curve: `--ease-out` /
`cubic-bezier(0.22, 1, 0.36, 1)`, which is Tailwind's default and `ease-out`.

## Pieces

| Piece | Where it lives | Used for |
|---|---|---|
| `Checkmark` | `components/ui/motion.jsx` | Success toasts, attendance punch, a clean Tally batch |
| `Odometer` | same | Monthly goal and analytics figure tiles. Not for totals that change while someone types |
| `collapseOut(el)` | same | Removing estimate lines, charges, cart items and wishlist cards. Remove the row from state once it resolves |
| `useFlip(ref, key)` | same | Reordering: sidebar links, analytics widgets, the wishlist grid. Put `data-flip={id}` on each item |
| `switchTheme(setTheme, next, event)` | same | Every theme toggle. The new theme grows out of the button that was pressed |
| `DRAG_LIFT`, `DRAG_EASE` | `hooks/usePointerSort.js` | The item being dragged sits lifted where it will land |
| Toast stack | `app/stock/components/stock-toast.js` | One stack, newest in front. It opens on hover, focus or tap, and stays open while you read it. Errors stay until dismissed. On phones it sits at the top, clear of the save bars |
| Sliding tab chip | `app/stock/components/tab-track.js` | Every `TabTrack` strip. Callers change nothing |
| `.count-pop` | `styles/globals.css` | Cart badge and wishlist heart. Plays only on a change, never on load |
| `.hit-area` | same | A 44px tap target around a smaller control. The control must be positioned (`relative` or `absolute`) |

## Timings

| Interaction | Duration |
|---|---|
| Button press / release | 80ms to scale 0.98 / 150ms back |
| Tab chip | 180ms |
| Menus, popovers, selects | 150ms, from scale 0.97 |
| Bottom sheet | 250ms in, 150ms out |
| `<details>` open and close | 200ms on natural height, where the browser supports `interpolate-size` |
| Toast stack | 200ms |
| Checkmark | 220ms |
| Odometer | 250ms |
| Delete collapse | 220ms |
| Reorder slide | 200ms |
| Theme reveal | 280ms |
| Search results | No animation |

## Rules

- Reduced motion: movement stops, and fades or instant changes take its place. Each piece checks for it.
- Nothing blocks input, loops, bounces or animates layout properties (`top`, `width`) on routine updates. Use transforms instead. The header and sticky search share `--stock-tuck`.
- No animated money while typing. The estimate's sticky total is plain text.
- Keyboard shortcuts stay immediate.
