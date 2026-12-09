// Hourly from 10:00 to 20:00 in India (04:30–14:30 UTC, 11 calls a day): warns
// approvers when a Tally PC stops sending. The work is in the app's own route.
const run = async () => {
  const res = await fetch(`${process.env.URL}/api/stock/tally-sync/watch`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  const text = await res.text();
  console.log('tally-watch:', res.status, text.slice(0, 500));
  return new Response(text, { status: res.status });
};

export default run;

export const config = { name: 'tally-watch', schedule: '30 4-14 * * *' };
