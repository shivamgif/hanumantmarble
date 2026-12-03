// 8 pm in India: each company's approvers get one summary alert. The work is
// in the app's own route, which knows tenants, notifications and phone alerts.
const run = async () => {
  const res = await fetch(`${process.env.URL}/api/stock/daily-summary`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  const text = await res.text();
  console.log('daily-summary:', res.status, text.slice(0, 500));
  return new Response(text, { status: res.status });
};

export default run;

export const config = { name: 'daily-summary', schedule: '30 14 * * *' };
