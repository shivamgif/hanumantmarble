// The inbox says the same thing once: twenty "New stock dispatch submitted: …"
// messages of one day become one row, "New dispatches · 20", that opens.
import { formatDay } from './dates.mjs';

// Task → the message it is written as (the API routes that call notifyUsers).
// The bracket is what tells one from the next.
const TASKS = [
  ['newPurchases', /^New stock purchase submitted: (\S+?)\. /],
  ['newDispatches', /^New stock dispatch submitted: (.+?)\. Review/],
  ['purchasesApproved', /^Stock purchase approved: (\S+?)\. /],
  ['dispatchesApproved', /^Dispatch (.+) approved\.$/],
];

function read(notice) {
  for (const [task, pattern] of TASKS) {
    const ref = pattern.exec(notice.message_text || '')?.[1];
    // Staff know the Tally number, not the app's own reference.
    if (ref) return { task, ref: /\((Tally invoice .+)\)$/.exec(ref)?.[1] || ref };
  }
  return { task: null, ref: null };
}

/** Newest first in, [{ day, rows: [{ task, notices: [{ …notice, ref }] }] }] out. A task of null is a message of its own. */
export function groupNotices(notices) {
  const days = [];
  for (const notice of notices) {
    const day = formatDay(notice.created_at);
    if (days.at(-1)?.day !== day) days.push({ day, rows: [] });
    const { rows } = days.at(-1);
    const { task, ref } = read(notice);
    const row = task && rows.find((r) => r.task === task);
    if (row) row.notices.push({ ...notice, ref });
    else rows.push({ task, notices: [{ ...notice, ref }] });
  }
  return days;
}
