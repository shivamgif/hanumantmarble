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
| Share and follow up | A saved estimate can be shared on WhatsApp or printed at once; approving is off while billing is in Tally (`ESTIMATE_APPROVAL` in `lib/gst-invoice.mjs`). The Estimates tab shows the customer's first Tally bill since, or how many days they have had none. | Share a pending estimate, a live proforma and an issued invoice with a permitted account. Check a rate under the minimum reaches managers only. Read-only users keep their existing restrictions. |
| Return to stock | Browser Back restores the saved search, location, sort, page and scroll position. The mobile summary remembers whether it was open. | Return from a product on page two after changing sort. Repeat with slow data and a shorter result set. |
| Clock in | A 10-second reminder waits for an empty toast stack. On phones it appears at the top without moving stock. Close silences it for that company and seller until the next Indian calendar day. | Check tracking disabled, already punched, device-only, phone-enabled and attendance-page states. A phone action opens Attendance. It never records a punch by itself. |

### Motivation without extra scrolling

The existing mobile disclosure shows a completed percentage and the amount to the next quarter of the monthly goal. For example, ₹42,000 against ₹1,00,000 shows 42% and ₹8,000 to reach 50%. Expand for the full balance, a link to Progress and suggested products. No additional analytics request runs on initial stock load.

- **Personal progress.** After reaching 100%, keep showing actual progress. Without a goal, Progress can use the best completed month in the available history. Returns affect net sales. A day off preserves the current run. The best run is limited to recent history.
- **Competition.** Compare percentages of individual monthly goals. Equal percentages share a place. Show a private rank, the seller's own gap and most-improved recognition. Suppress a one-person ranking. Target quality still matters, especially across divisions. Review goal differences with managers before attaching rewards.
- **Next action.** Tap a suggested product to open its current stock sheet. Idle stock totals can include broken goods, so check the detailed breakdown before quoting. On Progress, a phone action is available for a follow-up with a usable Indian mobile number. Review recent activity before calling. The list measures inactivity with this seller and can include someone buying from a colleague.

### Progress → Competition

Open **Progress → Competition** at `/stock/analytics?view=competition`. A manager or administrator who also sells can open **My Performance → Competition**. The existing personal view remains the default. Stock loads no extra data. Competition loads when opened and rechecks when the app returns to the foreground. The refresh control updates the view without leaving it.

| Result | Calculation and visibility |
|---|---|
| Weekly standings | Monday through Sunday in India time. An active seller with dashboard access and a positive monthly target participates. Each day contributes the current monthly target divided by that calendar month's length. Sales use the shared Tally and app calculation, excluding GST and deducting returns. Equal ratios share a position. The next amount is in the viewer's own rupees. |
| Team challenge | Reach 100% of the sum of weekly goals. The team sees aggregate progress and how many sellers met their own goal. At least three eligible sellers are needed to display aggregates. Individual ranking starts with two eligible sellers and positive net sales. |
| Visibility | Off by default. **Show my name to the team** allows sellers at the same company to see a name, weekly position, percentage and awards. Private sellers still count toward team results and rank. Gaps in the visible ranks are intentional. A private winner keeps the award. Every seller can see their own results. |
| Personal best | Compare this week's net sales with the best positive week in the previous eight completed weeks. Amounts are private in this view. A seller without a target can still compare past results. |
| Monthly recognition | The previous completed month awards the highest percentage of today's target, highest positive growth over a positive prior month, most distinct days with a sale, most distinct products sold again after 90–180 days and most mobile-identified returning customers after 45–180 days. Return intervals use company-wide sales history. Only positive results qualify. Ties share recognition. |

The server calculates results on demand. Changes to targets, staff eligibility or corrected transactions can change prior recognition. No award history or compensation decision is stored. The only new saved field is the account preference `ui_prefs.salesRecognition`. The server applies company and staff access checks and removes private names before returning a response. On opting out, other open views reflect the change on their next refresh.

### Pilot checks

Use test accounts to confirm opt-in, opt-out, a tied result, a credit note and a week spanning two months. Verify that another company cannot see the participants, that no peer amounts or customer details appear in the competition response, and that the current seller stays visible below the top five.

Measure the median time to a correct quote, accidental duplicate estimates, customer follow-ups that lead to a sale and seller feedback. Test across busy and quiet divisions. Count completed business outcomes. Counting calls or drafts alone could encourage duplicate contact and unnecessary estimates.

## Tally and site-wide audit

| Area | Current implementation | Next check or improvement |
|---|---|---|
| Settings → Tally → Products | Separate Spelling, Stock groups, Products, Duplicates and Divisions jobs. The initial job follows the outstanding work. Selecting a group opens its items with retry and a route back. Mapping changes refresh proposals, retain manual edits and preserve other batch choices. | Test a large group, edit one proposal, change the mapping, simulate a failed request, retry and return. Verify focus and scroll restoration. If reviewers still switch groups repeatedly, add Next unresolved group after a successful save, respecting active filters. |
| Counts, moves and rates | Browse location filtering pauses in edit modes. The editor's own godown controls the operation. | Check a zero-balance item, switch godowns with unsaved quantities and exit back to the prior filter. |
| Invoices, customers and approvals | Document status and follow-up actions are closer to the relevant record. An estimate is shared without approval. | Observe a seller handling a requested correction. Keep the return path to the originating queue or customer. Verify print and read-only views. |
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

Text decode would slow down reading stock and prices. The standings use plain names with explicit consent. Sales rows keep visible controls instead of swipe-only actions. No scroll-driven decorative sequence belongs in a repeated sales task.

## Verification

Run `npm test`, `node scripts/check-streak.mjs`, `node scripts/check-analytics-sql.mjs`, `npm run lint` and `npm run build`. The additional Webpack build checks that Tally display helpers stay independent of the server XML parser.

The table checks above are acceptance tests for a signed-in staging session. Device testing remains open. Include iOS Safari with the keyboard open, Android Chrome, desktop keyboard navigation, reduced motion, slow connections and a company switch. Use test records and stop before sending a real message.
