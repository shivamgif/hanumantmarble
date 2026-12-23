import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDay, formatDayTime } from './dates.mjs';

test('one date format, on India\'s calendar', () => {
  assert.equal(formatDay('2026-11-05'), '5 Nov 2026');
  assert.equal(formatDay('2026-11-05', { year: false }), '5 Nov');
  assert.equal(formatDay('2026-11-04T19:00:00.000Z'), '5 Nov 2026'); // 00:30 on the 5th in India
  assert.match(formatDayTime('2026-11-05T10:35:00.000Z'), /^5 Nov 2026, 4:05\s?pm$/i);
  assert.match(formatDayTime('2026-11-05T10:35:00.000Z', { year: false }), /^5 Nov,? 4:05\s?pm$/i);
  for (const none of [null, undefined, '', 'soon']) assert.equal(formatDay(none), '');
  assert.deepEqual(['2026-11-05'].map(formatDay), ['5 Nov 2026']); // safe as a map callback
});
