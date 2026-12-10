// Builds lib/pincodes-up.json: { "226001": [lat, lng], ... } for Uttar Pradesh.
// Source: India Post "All India Pincode Directory" (data.gov.in, Open Government
// Data licence), the CSV with Latitude/Longitude columns. Each PIN's position is
// the median of its post offices that sit inside UP's bounding box, so one bad
// row can't drag it away.
//   node scripts/build-pincodes.mjs path/to/pincode.csv
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/build-pincodes.mjs <pincode.csv>');
  process.exit(1);
}

// All fields in this CSV are quoted and none contain quotes or commas inside.
const parse = (line) => line.split('","').map((f) => f.replace(/^"|"$/g, '').trim());
const [head, ...rows] = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const col = Object.fromEntries(parse(head).map((name, i) => [name, i]));

const inUp = (lat, lng) => lat >= 23.5 && lat <= 31 && lng >= 77 && lng <= 85;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const byPin = new Map();
for (const line of rows) {
  const f = parse(line);
  if (f[col.StateName] !== 'UTTAR PRADESH') continue;
  const pin = f[col.Pincode];
  const lat = Number(f[col.Latitude]);
  const lng = Number(f[col.Longitude]);
  // UP PINs run 20xxxx-28xxxx; a few rows file another state's PIN under UP.
  if (!/^2[0-8]\d{4}$/.test(pin) || !inUp(lat, lng)) continue;
  if (!byPin.has(pin)) byPin.set(pin, []);
  byPin.get(pin).push([lat, lng]);
}

const out = {};
for (const pin of [...byPin.keys()].sort()) {
  const pts = byPin.get(pin);
  out[pin] = [+median(pts.map((p) => p[0])).toFixed(4), +median(pts.map((p) => p[1])).toFixed(4)];
}
writeFileSync(new URL('../lib/pincodes-up.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${Object.keys(out).length} PINs written to lib/pincodes-up.json`);
