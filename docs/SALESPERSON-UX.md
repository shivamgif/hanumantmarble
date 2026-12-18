# Salesperson experience and site audit

December 2026 · Implementation notes and next steps

## Mobile sales

The first task is to answer “Do we have it?” while the customer is present. The second is to turn that answer into an estimate without losing the product or the work already in progress.

| Decision | What the seller sees | How to verify |
|---|---|---|
| Find the task | Stock → Sales → Progress → Attendance in the default top tabs. Personal arrangements take precedence. More still holds secondary actions. | Check a new seller and one with saved navigation preferences. |
| Check stock | Search and filter by location. The detail sheet names the location, separates loose pieces and broken stock, and warns about promises across the company. | Pick a godown and compare with All locations. Promises are company-wide. Never subtract the entire company commitment from a single godown. |
| Start a quote | Tap the visible + on a row, or use Add to estimate after reading stock details. | Both should open the same editor with the right product. No swipe or persistent bottom navigation required. |
| Protect work | A saved draft prompts the seller to resume, start fresh or cancel. Add more products in the editor. Complete lines fold as new ones are added. | Cancel and resume separately. Check the original customer, quantities, rates and duplicate item handling. |
| Check the amount | The running total and save actions stay together. Removing a line or charge briefly disables submission until the total reflects the deletion. | Try Save and the keyboard shortcut during removal. Compare the final sum with the saved lines. |
| Get approval | The save message explains eligibility. Open the document, check its status in place or return to the app after approval. | A plain pending estimate cannot be shared. Check a numbered live proforma and an issued invoice with a permitted account. Read-only users keep their existing restrictions. |
| Return to stock | Browser Back restores the saved search, location, sort, page and scroll position. The mobile summary remembers whether it was open. | Return from a product on page two after changing sort. Repeat with slow data and a shorter result set. |
| Clock in | A 10-second reminder waits for an empty toast stack. On phones it appears at the top without moving stock. Close silences it for that company and seller until the next Indian calendar day. | Check tracking disabled, already punched, device-only, phone-enabled and attendance-page states. A phone action opens Attendance. It never records a punch by itself. |

### Motivation without extra scrolling

The existing mobile disclosure shows a completed percentage and the amount to the next quarter of the monthly goal. For example, ₹42,000 against ₹1,00,000 shows 42% and ₹8,000 to reach 50%. Expand for the full balance, a link to Progress and suggested products. No additional analytics request runs on initial stock load.

- **Personal progress.** After reaching 100%, keep showing actual progress. Without a goal, Progress can use the best completed month in the available history. Returns affect net sales. A day off preserves the current run. The best run is limited to recent history.
- **Competition.** Compare percentages of individual monthly goals. Equal percentages share a place. Show a private rank, the seller's own gap and most-improved recognition. Suppress a one-person ranking. Target quality still matters, especially across divisions. Review goal differences with managers before attaching rewards.
- **Next action.** Tap a suggested product to open its current stock sheet. Idle stock totals can include broken goods, so check the detailed breakdown before quoting. On Progress, a phone action is available for a follow-up with a usable Indian mobile number. Review recent activity before calling. The list measures inactivity with this seller and can include someone buying from a colleague.

### Next experiment, pending team agreement

Pilot a cooperative weekly goal in Progress. Let the team choose a target for the number of sellers reaching their personal weekly pace. Show one aggregate count and each seller's own next step. Keep named recognition opt-in. Avoid publishing individual sales, customer names or a bottom-ranked list. Exclude people without targets from the denominator and skip small groups where individual results would be obvious.

Measure the median time to a correct quote, accidental duplicate estimates, customer follow-ups that lead to a sale and seller feedback. Test across busy and quiet divisions. Count completed business outcomes. Counting calls or drafts alone could encourage duplicate contact and unnecessary estimates.

## Tally and site-wide audit

| Area | Current implementation | Next check or improvement |
|---|---|---|
| Settings → Tally → Products | Separate Spelling, Stock groups, Products, Duplicates and Divisions jobs. The initial job follows the outstanding work. Selecting a group opens its items with retry and a route back. Mapping changes refresh proposals, retain manual edits and preserve other batch choices. | Test a large group, edit one proposal, change the mapping, simulate a failed request, retry and return. Verify focus and scroll restoration. If reviewers still switch groups repeatedly, add Next unresolved group after a successful save, respecting active filters. |
| Counts, moves and rates | Browse location filtering pauses in edit modes. The editor's own godown controls the operation. | Check a zero-balance item, switch godowns with unsaved quantities and exit back to the prior filter. |
| Invoices, customers and approvals | Document status and follow-up actions are closer to the relevant record. Approval and sharing remain separate. | Observe a seller handling a requested correction. Keep the return path to the originating queue or customer. Verify print and read-only views. |
| Analytics and admin | Personal Progress links to the action behind a suggestion. Drag reorder and saved layouts remain available. | Make sure salespeople can explain net sales, returns, goal pace and the difference between an order and a dispatch. Add definitions where interviews expose confusion. |
| Accounts and settings | Dense staff tables and permission-specific actions use the existing shared controls. | Test narrow screens for clipped labels, empty states and access boundaries. Prioritize direct links back to the matching record over new dashboard panels. |
| Storefront, showroom and villa | Gallery depth, comparison transitions, wishlist and cart feedback use the existing motion system. Wishlist storage remains unchanged. | Check long product names, item removal, keyboard access, quote links and Back after opening a room. |
| Accessibility and language | English and Hindi labels, safe-area padding, keyboard shortcuts and reduced-motion paths. | Test larger text and long Hindi labels at 320, 375 and 430 CSS pixels. Compare visible stock rows before and after. Search, prices and save actions must stay legible. |

## Catalog coverage

Seven patterns from the [catalog's transition collection](https://shivamgif.github.io/catalog/) have equivalents in the code. See [Motion](MOTION.md) for files and timings.

| Catalog pattern | App use |
|---|---|
| Dark-mode wipe | Theme switch from the tapped control, 280 ms where supported |
| Number odometer | Updated goal, rank and analytics figures. Typing an estimate updates money immediately. |
| Drag lift | Reorder sidebar links and analytics widgets |
| Toast stack | Success, errors and clock-in reminders. Actionable errors take precedence over attendance. |
| Checkmark draw | Successful saves, attendance and completed Tally batches |
| Carousel depth | Mobile project gallery |
| Delete collapse | Estimate lines, charges, cart and wishlist |

Text decode would slow down reading stock and prices. An avatar fan would conflict with anonymous ranking. Sales rows keep visible controls instead of swipe-only actions. No scroll-driven decorative sequence belongs in a repeated sales task.

## Verification

Run `npm test`, `node scripts/check-streak.mjs`, `node scripts/check-analytics-sql.mjs`, `npm run lint` and `npm run build`. The additional Webpack build checks that Tally display helpers stay independent of the server XML parser.

The table checks above are acceptance tests for a signed-in staging session. Device testing remains open. Include iOS Safari with the keyboard open, Android Chrome, desktop keyboard navigation, reduced motion, slow connections and a company switch. Use test records and stop before sending a real message.
