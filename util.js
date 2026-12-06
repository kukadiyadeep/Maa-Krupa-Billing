const crypto = require('crypto');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

const STATES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh', '96': 'Other Country (Export)', '97': 'Other Territory'
};

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function checkGstin(g) {
  g = String(g || '').trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { valid: false, error: 'Invalid GSTIN format' };
  let s = 0;
  for (let i = 0; i < 14; i++) { const p = B36.indexOf(g[i]) * (i % 2 ? 2 : 1); s += Math.floor(p / 36) + (p % 36); }
  if (B36[(36 - (s % 36)) % 36] !== g[14]) return { valid: false, error: 'GSTIN check digit does not match' };
  const sc = g.slice(0, 2);
  return { valid: true, gstin: g, state_code: sc, state: STATES[sc] || '', pan: g.slice(2, 12) };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
function intWords(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const cr = Math.floor(n / 1e7); n %= 1e7;
  const la = Math.floor(n / 1e5); n %= 1e5;
  const th = Math.floor(n / 1e3); n %= 1e3;
  const hu = Math.floor(n / 100); const re = n % 100;
  if (cr) parts.push(intWords(cr) + ' Crore');
  if (la) parts.push(two(la) + ' Lakh');
  if (th) parts.push(two(th) + ' Thousand');
  if (hu) parts.push(ONES[hu] + ' Hundred');
  if (re) parts.push(two(re));
  return parts.join(' ');
}
function amountInWords(amount) {
  const a = Math.abs(round2(amount));
  const r = Math.floor(a); const p = Math.round((a - r) * 100);
  let s = 'Rupees ' + intWords(r);
  if (p) s += ' and ' + two(p) + ' Paise';
  return s + ' Only';
}

const pad = (n, w) => String(n).padStart(w, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`; };
function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1, 2)}-${pad(dt.getDate(), 2)}`;
}
function daysBetween(a, b) { // b - a in days
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s).getTime());
// Financial year (April-March by default). Returns {label:'26-27', start, end}
function fyOf(dateStr, startMonth = 4) {
  const [y, m] = dateStr.split('-').map(Number);
  const sy = m >= startMonth ? y : y - 1;
  const ey = sy + 1;
  const start = `${sy}-${pad(startMonth, 2)}-01`;
  const end = addDays(`${ey}-${pad(startMonth, 2)}-01`, -1);
  return { label: `${String(sy).slice(2)}-${String(ey).slice(2)}`, long: `${sy}-${String(ey).slice(2)}`, start, end };
}
const fmtDate = s => s ? s.split('-').reverse().join('-') : '';
const inr = n => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(pw, salt, 64);
  const b = Buffer.from(hash, 'hex');
  return b.length === h.length && crypto.timingSafeEqual(h, b);
}

module.exports = { round2, num, STATES, checkGstin, amountInWords, todayStr, addDays, daysBetween, isDate, fyOf, fmtDate, inr, hashPassword, verifyPassword, pad };
