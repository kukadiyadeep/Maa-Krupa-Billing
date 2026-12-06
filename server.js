const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { db, DB_PATH, DATA_DIR, getSettings, DEFAULT_SETTINGS, tx, audit, q, q1, run, ensureDb } = require('./db');
const U = require('./util');
const C = require('./calc');
const PDF = require('./pdf');
const { runReport, reportList, ledgerSpec } = require('./reports');
const { round2, num, todayStr, isDate, fyOf, checkGstin, amountInWords, addDays, STATES } = U;

const PORT = parseInt(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '6mb' }));

app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error('Database Initialization Error:', err);
    res.status(500).json({ error: 'Database Initialization Error: ' + err.message });
  }
});

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = (m, extra) => new HttpError(400, m, extra);
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
const s = v => (v === undefined || v === null ? '' : String(v).trim());
const BASE = { viewer: 1, staff: 2, admin: 3 };

// ----------------------------------------------------------------- auth
const parseCookies = h => Object.fromEntries((h || '').split(';').map(c => c.trim().split('=')).filter(a => a[0]).map(a => [a[0], decodeURIComponent(a.slice(1).join('='))]));
const SESSION_MS = 12 * 3600 * 1000;
function auth(req, res, next) {
  const tok = parseCookies(req.headers.cookie).sid;
  if (tok) {
    const r = q1('SELECT s.created_at AS sess_at, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.active=1', tok);
    if (r && Date.now() - r.sess_at < SESSION_MS) { req.user = { id: r.id, username: r.username, name: r.name, role: r.role }; return next(); }
  }
  res.status(401).json({ error: 'Please login', login: true });
}
const need = role => (req, res, next) => BASE[req.user.role] >= BASE[role] ? next() : res.status(403).json({ error: 'You do not have permission for this action' });
const attempts = new Map();

app.post('/api/login', wrap((req, res) => {
  const ip = req.ip, a = attempts.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 15 * 60000) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 8) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
  const u = q1('SELECT * FROM users WHERE lower(username)=lower(?) AND active=1', s(req.body.username));
  if (!u || !U.verifyPassword(s(req.body.password), u.password_hash)) { a.n++; attempts.set(ip, a); audit(s(req.body.username), 'login_failed', 'user', null, { ip }); throw new HttpError(401, 'Wrong username or password'); }
  attempts.delete(ip);
  const tok = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE created_at<?', Date.now() - SESSION_MS);
  run('INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)', tok, u.id, Date.now());
  res.setHeader('Set-Cookie', `sid=${tok}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`);
  audit(u.username, 'login', 'user', u.id, {});
  res.json({ user: { id: u.id, username: u.username, name: u.name, role: u.role }, default_password: U.verifyPassword('admin123', u.password_hash) });
}));
app.post('/api/logout', (req, res) => {
  const tok = parseCookies(req.headers.cookie).sid; if (tok) run('DELETE FROM sessions WHERE token=?', tok);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0'); res.json({ ok: true });
});
app.use('/api', auth);
app.use('/api', (req, res, next) => (req.method === 'GET' || req.method === 'HEAD' || BASE[req.user.role] >= 2 ? next() : res.status(403).json({ error: 'View-only user: changes are not allowed' })));

app.get('/api/me', (req, res) => { const u = q1('SELECT password_hash FROM users WHERE id=?', req.user.id); res.json({ user: req.user, default_password: U.verifyPassword('admin123', u.password_hash) }); });
app.post('/api/change-password', wrap((req, res) => {
  const u = q1('SELECT * FROM users WHERE id=?', req.user.id);
  if (!U.verifyPassword(s(req.body.current), u.password_hash)) throw bad('Current password is wrong');
  if (s(req.body.password).length < 6) throw bad('New password must be at least 6 characters');
  run('UPDATE users SET password_hash=? WHERE id=?', U.hashPassword(s(req.body.password)), u.id);
  audit(req.user.username, 'change_password', 'user', u.id, {}); res.json({ ok: true });
}));

// ----------------------------------------------------------------- settings & users
const PUBLIC_SETTINGS = ['company_name', 'gstin', 'state', 'state_code', 'gst_rates', 'default_gst', 'units', 'default_terms_days', 'invoice_prefix', 'challan_prefix', 'phone', 'email', 'address', 'fy_start_month', 'logo'];
app.get('/api/settings', (req, res) => {
  const S = getSettings();
  res.json(req.user.role === 'admin' ? S : Object.fromEntries(PUBLIC_SETTINGS.map(k => [k, S[k]])));
});
app.put('/api/settings', need('admin'), wrap((req, res) => {
  const b = req.body, out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in b) out[k] = typeof b[k] === 'string' ? b[k] : String(b[k] ?? '');
  if (!s(out.company_name || 'x')) throw bad('Company name is required');
  if (out.gstin && !checkGstin(out.gstin).valid) throw bad('Company GSTIN is not valid: ' + checkGstin(out.gstin).error);
  for (const k of ['invoice_prefix', 'challan_prefix', 'receipt_prefix', 'credit_note_prefix', 'debit_note_prefix']) if (k in out && !/^[A-Za-z0-9-]{1,10}$/.test(out[k])) throw bad('Prefix may only contain letters, digits and "-" (max 10)');
  if ('fy_start_month' in out && !(parseInt(out.fy_start_month) >= 1 && parseInt(out.fy_start_month) <= 12)) throw bad('Financial year start month must be 1-12');
  if ('gst_rates' in out && !out.gst_rates.split(',').every(x => isFinite(parseFloat(x)))) throw bad('GST rates must be numbers separated by commas');
  for (const k of ['logo', 'signature']) if (out[k] && (out[k].length > 1500000 || !out[k].startsWith('data:image/'))) throw bad('Image is too large (max ~1 MB) or not an image');
  tx(() => { for (const [k, v] of Object.entries(out)) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v); });
  audit(req.user.username, 'update', 'settings', null, { keys: Object.keys(out).filter(k => k !== 'logo' && k !== 'signature') });
  res.json(getSettings());
}));
app.get('/api/users', need('admin'), (req, res) => res.json(q('SELECT id,username,name,role,active,created_at FROM users ORDER BY id')));
app.post('/api/users', need('admin'), wrap((req, res) => {
  const b = req.body;
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(s(b.username))) throw bad('Username: 3-30 letters/digits');
  if (s(b.password).length < 6) throw bad('Password must be at least 6 characters');
  if (!BASE[b.role]) throw bad('Invalid role');
  if (q1('SELECT id FROM users WHERE lower(username)=lower(?)', b.username)) throw bad('Username already exists');
  const r = run('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)', s(b.username), s(b.name), U.hashPassword(s(b.password)), b.role);
  audit(req.user.username, 'create', 'user', r.lastInsertRowid, { username: b.username, role: b.role }); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/users/:id', need('admin'), wrap((req, res) => {
  const u = q1('SELECT * FROM users WHERE id=?', req.params.id); if (!u) throw new HttpError(404, 'User not found');
  const b = req.body, role = b.role || u.role, active = 'active' in b ? (b.active ? 1 : 0) : u.active;
  if (!BASE[role]) throw bad('Invalid role');
  if ((role !== 'admin' || !active) && u.role === 'admin' && q1("SELECT COUNT(*) c FROM users WHERE role='admin' AND active=1 AND id<>?", u.id).c === 0) throw bad('At least one active admin is required');
  run('UPDATE users SET name=?, role=?, active=? WHERE id=?', 'name' in b ? s(b.name) : u.name, role, active, u.id);
  if (s(b.password)) { if (s(b.password).length < 6) throw bad('Password must be at least 6 characters'); run('UPDATE users SET password_hash=? WHERE id=?', U.hashPassword(s(b.password)), u.id); }
  if (!active) run('DELETE FROM sessions WHERE user_id=?', u.id);
  audit(req.user.username, 'update', 'user', u.id, { role, active, password_reset: !!s(b.password) }); res.json({ ok: true });
}));

app.get('/api/history/:entity/:id', (req, res) => res.json(q('SELECT ts,user,action,detail FROM audit_log WHERE entity=? AND entity_id=? ORDER BY id DESC LIMIT 50', req.params.entity, +req.params.id)));
app.get('/api/meta', (req, res) => res.json({ states: STATES }));
app.get('/api/gstin/:g', (req, res) => res.json(checkGstin(req.params.g)));
app.get('/api/audit', need('admin'), (req, res) => {
  const like = '%' + s(req.query.q) + '%';
  res.json(q('SELECT * FROM audit_log WHERE (user LIKE ? OR action LIKE ? OR entity LIKE ? OR detail LIKE ?) ORDER BY id DESC LIMIT 300', like, like, like, like));
});

// ----------------------------------------------------------------- helpers
const like = v => '%' + s(v) + '%';
function validEmail(e) { return !e || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); }
function validPhone(p) { return !p || /^[0-9+\-\s()]{7,18}$/.test(p); }
function sendFile(res, name, type, buf) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.\- ]/g, '_')}"`);
  res.send(buf);
}
function sendPdf(req, res, doc, name) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${name.replace(/[^\w.\- ]/g, '_')}.pdf"`);
  doc.pipe(res);
}
async function sendTable(req, res, spec, filename) {
  const fmt = s(req.query.format || 'json').toLowerCase(), S = getSettings();
  if (fmt === 'json') return res.json(spec);
  const cols = spec.columns;
  if (fmt === 'pdf') return sendPdf(req, res, PDF.tablePdf(spec, S), filename);
  if (fmt === 'csv') {
    const esc = v => { v = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const lines = [cols.map(c => esc(c.label)).join(',')];
    for (const r of spec.rows) lines.push(cols.map(c => esc(c.type === 'date' ? U.fmtDate(r[c.key]) : r[c.key])).join(','));
    if (spec.totals) lines.push(cols.map(c => esc(spec.totals[c.key])).join(','));
    return sendFile(res, filename + '.csv', 'text/csv; charset=utf-8', Buffer.from('﻿' + lines.join('\r\n')));
  }
  if (fmt === 'xlsx') {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Report');
    ws.addRow([S.company_name]).font = { bold: true, size: 14 }; ws.addRow([spec.title]).font = { bold: true, size: 12 }; ws.addRow([spec.subtitle || '']); ws.addRow([]);
    const hr = ws.addRow(cols.map(c => c.label));
    hr.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F4B' } }; });
    const add = (r, bold) => {
      const row = ws.addRow(cols.map(c => c.type === 'date' ? (r[c.key] ? U.fmtDate(r[c.key]) : '') : (r[c.key] === undefined ? null : r[c.key])));
      cols.forEach((c, i) => { if (c.type === 'money') row.getCell(i + 1).numFmt = '#,##0.00'; });
      if (bold) row.font = { bold: true };
    };
    spec.rows.forEach(r => add(r)); if (spec.totals) add(spec.totals, true);
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(12, Math.min(40, c.label.length + 6, ...spec.rows.slice(0, 60).map(r => String(r[c.key] ?? '').length + 2))); });
    return sendFile(res, filename + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from(await wb.xlsx.writeBuffer()));
  }
  throw bad('Unknown format');
}
const dateRange = qy => { const from = s(qy.from), to = s(qy.to); if ((from && !isDate(from)) || (to && !isDate(to))) throw bad('Invalid date'); return { from, to }; };
const monthRange = (kind) => {
  const t = new Date(); const y = t.getFullYear(), m = t.getMonth(); const p = n => String(n).padStart(2, '0');
  const last = (yy, mm) => new Date(yy, mm + 1, 0).getDate();
  if (kind === 'this_month') return { from: `${y}-${p(m + 1)}-01`, to: `${y}-${p(m + 1)}-${p(last(y, m))}` };
  if (kind === 'last_month') { const d = new Date(y, m - 1, 1); return { from: `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`, to: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(last(d.getFullYear(), d.getMonth()))}` }; }
  if (kind === 'this_year') { const f = fyOf(todayStr(), parseInt(getSettings().fy_start_month) || 4); return { from: f.start, to: f.end }; }
  return {};
};
const rangeFromQuery = qy => (qy.range && qy.range !== 'custom' ? monthRange(qy.range) : dateRange(qy));

// ----------------------------------------------------------------- customers
const CUST_FIELDS = ['name', 'contact_person', 'mobile', 'whatsapp', 'email', 'billing_address', 'shipping_address', 'city', 'state', 'state_code', 'pin', 'gstin', 'pan', 'customer_type', 'broker', 'notes'];
function cleanParty(b, id, table) {
  const o = {};
  for (const f of CUST_FIELDS) o[f] = s(b[f]);
  if (!o.name) throw bad('Customer name is required');
  if (!validPhone(o.mobile) || !validPhone(o.whatsapp)) throw bad('Mobile / WhatsApp number looks invalid');
  if (!validEmail(o.email)) throw bad('Email address looks invalid');
  if (o.pin && !/^\d{6}$/.test(o.pin)) throw bad('PIN code must be 6 digits');
  o.gstin = o.gstin.toUpperCase();
  if (o.gstin) {
    const g = checkGstin(o.gstin); if (!g.valid) throw bad(g.error + ' (GSTIN: ' + o.gstin + ')');
    o.state_code = g.state_code; o.state = g.state || o.state; if (!o.pan) o.pan = g.pan; // GSTIN's first two digits decide the state
    const dup = q1(`SELECT id,name FROM ${table} WHERE gstin=? AND active=1 AND id<>?`, o.gstin, id || 0);
    if (dup) throw bad(`GSTIN already used by "${dup.name}"`);
  }
  if (o.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(o.pan.toUpperCase())) throw bad('PAN format is invalid'); o.pan = o.pan.toUpperCase();
  if (o.state_code && !STATES[o.state_code]) throw bad('Unknown state code'); if (o.state_code && !o.state) o.state = STATES[o.state_code];
  if (!o.shipping_address) o.shipping_address = o.billing_address;
  if (!o.whatsapp) o.whatsapp = o.mobile;
  o.opening_balance = round2(num(b.opening_balance)); o.credit_limit = Math.max(0, round2(num(b.credit_limit)));
  o.credit_days = b.credit_days === '' || b.credit_days === undefined ? parseInt(getSettings().default_terms_days) || 30 : Math.max(0, parseInt(b.credit_days) || 0);
  const dupn = q1(`SELECT id FROM ${table} WHERE lower(name)=lower(?) AND active=1 AND id<>?`, o.name, id || 0);
  if (dupn) throw bad('A record with this name already exists');
  return o;
}
app.get('/api/customers', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(c.name LIKE ? OR c.mobile LIKE ? OR c.whatsapp LIKE ? OR c.gstin LIKE ? OR c.city LIKE ?)'); p.push(...Array(5).fill(like(req.query.q))); }
  if (!req.query.all) w.push('c.active=1');
  res.json(C.allCustomerSummaries(w.join(' AND '), ...p));
});
app.get('/api/customers/export', wrap(async (req, res) => {
  const rows = C.allCustomerSummaries('c.active=1');
  await sendTable(req, res, { title: 'Customer List', subtitle: 'As on ' + U.fmtDate(todayStr()), columns: [{ key: 'name', label: 'Customer', w: 2.4 }, { key: 'contact_person', label: 'Contact', w: 1.2 }, { key: 'mobile', label: 'Mobile', w: 1 },
    { key: 'gstin', label: 'GSTIN', w: 1.6 }, { key: 'city', label: 'City', w: 1 }, { key: 'state', label: 'State', w: 1 }, { key: 'broker', label: 'Broker', w: 1 }, { key: 'credit_days', label: 'Credit Days', type: 'num', w: 0.6 },
    { key: 'invoiced', label: 'Invoiced', type: 'money', w: 1 }, { key: 'outstanding', label: 'Outstanding', type: 'money', w: 1 }], rows, totals: { name: 'TOTAL', invoiced: round2(rows.reduce((a, r) => a + r.invoiced, 0)), outstanding: round2(rows.reduce((a, r) => a + r.outstanding, 0)) } }, 'Customers');
}));
app.get('/api/customers/:id', wrap((req, res) => {
  const c = C.customerSummary(req.params.id); if (!c) throw new HttpError(404, 'Customer not found');
  c.invoices = C.invoicesWithBalance('customer_id=?', c.id).reverse();
  c.receipts = q('SELECT * FROM receipts WHERE customer_id=? ORDER BY date DESC, id DESC', c.id);
  c.notes = q('SELECT * FROM notes WHERE customer_id=? ORDER BY date DESC, id DESC', c.id);
  c.challans = q('SELECT id,number,date,item_name,lot_no,total_taka,total_meters,status,invoice_id FROM challans WHERE customer_id=? ORDER BY date DESC, id DESC', c.id);
  res.json(c);
}));
app.post('/api/customers', need('staff'), wrap((req, res) => {
  const o = cleanParty(req.body, 0, 'customers'); const f = [...CUST_FIELDS, 'opening_balance', 'credit_limit', 'credit_days'];
  const r = run(`INSERT INTO customers(${f.join(',')}) VALUES(${f.map(() => '?').join(',')})`, ...f.map(k => o[k]));
  audit(req.user.username, 'create', 'customer', r.lastInsertRowid, { name: o.name }); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/customers/:id', need('staff'), wrap((req, res) => {
  const id = +req.params.id; if (!q1('SELECT id FROM customers WHERE id=?', id)) throw new HttpError(404, 'Customer not found');
  const o = cleanParty(req.body, id, 'customers'); const f = [...CUST_FIELDS, 'opening_balance', 'credit_limit', 'credit_days'];
  run(`UPDATE customers SET ${f.map(k => k + '=?').join(',')} WHERE id=?`, ...f.map(k => o[k]), id);
  audit(req.user.username, 'update', 'customer', id, { name: o.name }); res.json({ ok: true });
}));
app.delete('/api/customers/:id', need('admin'), wrap((req, res) => {
  const id = +req.params.id; const c = q1('SELECT * FROM customers WHERE id=?', id); if (!c) throw new HttpError(404, 'Customer not found');
  const used = q1('SELECT (SELECT COUNT(*) FROM invoices WHERE customer_id=?)+(SELECT COUNT(*) FROM receipts WHERE customer_id=?)+(SELECT COUNT(*) FROM notes WHERE customer_id=?)+(SELECT COUNT(*) FROM challans WHERE customer_id=?) n', id, id, id, id).n;
  if (used) { run('UPDATE customers SET active=0 WHERE id=?', id); audit(req.user.username, 'deactivate', 'customer', id, { name: c.name, reason: 'has transactions' }); return res.json({ deactivated: true }); }
  run('DELETE FROM customers WHERE id=?', id); audit(req.user.username, 'delete', 'customer', id, { name: c.name }); res.json({ deleted: true });
}));
app.get('/api/customers/:id/ledger', wrap((req, res) => { const { from, to } = rangeFromQuery(req.query); const L = C.customerLedger(req.params.id, from, to); if (!L) throw new HttpError(404, 'Customer not found'); res.json({ ...L, from, to }); }));
app.get('/api/customers/:id/statement', wrap(async (req, res) => {
  const { from, to } = rangeFromQuery(req.query); const L = C.customerLedger(req.params.id, from, to); if (!L) throw new HttpError(404, 'Customer not found');
  const spec = { title: 'Statement of Account - ' + L.customer.name, subtitle: (from || to ? `Period: ${from ? U.fmtDate(from) : 'start'} to ${to ? U.fmtDate(to) : U.fmtDate(todayStr())}` : 'All transactions') + (L.customer.gstin ? '   |   GSTIN: ' + L.customer.gstin : ''), ...ledgerSpec(L, '') };
  await sendTable(req, res, spec, 'Statement ' + L.customer.name);
}));

// ----------------------------------------------------------------- suppliers
app.get('/api/suppliers', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(s.name LIKE ? OR s.mobile LIKE ? OR s.gstin LIKE ?)'); p.push(like(req.query.q), like(req.query.q), like(req.query.q)); }
  if (!req.query.all) w.push('s.active=1');
  res.json(C.allSupplierSummaries(w.join(' AND '), ...p));
});
const SUP_FIELDS = ['name', 'contact_person', 'mobile', 'email', 'address', 'city', 'state', 'state_code', 'pin', 'gstin', 'pan', 'notes'];
function cleanSupplier(b, id) {
  const o = cleanParty({ ...b, billing_address: b.address }, id, 'suppliers'); const r = {};
  for (const f of SUP_FIELDS) r[f] = f === 'address' ? o.billing_address : o[f];
  r.opening_balance = o.opening_balance; return r;
}
app.get('/api/suppliers/:id', wrap((req, res) => {
  const x = C.allSupplierSummaries('s.id=?', req.params.id)[0]; if (!x) throw new HttpError(404, 'Supplier not found');
  x.purchases = q('SELECT * FROM purchases WHERE supplier_id=? ORDER BY date DESC, id DESC', x.id);
  x.payments = q('SELECT * FROM purchase_payments WHERE supplier_id=? ORDER BY date DESC, id DESC', x.id); res.json(x);
}));
app.post('/api/suppliers', need('staff'), wrap((req, res) => {
  const o = cleanSupplier(req.body, 0); const f = [...SUP_FIELDS, 'opening_balance'];
  const r = run(`INSERT INTO suppliers(${f.join(',')}) VALUES(${f.map(() => '?').join(',')})`, ...f.map(k => o[k]));
  audit(req.user.username, 'create', 'supplier', r.lastInsertRowid, { name: o.name }); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/suppliers/:id', need('staff'), wrap((req, res) => {
  const id = +req.params.id; if (!q1('SELECT id FROM suppliers WHERE id=?', id)) throw new HttpError(404, 'Supplier not found');
  const o = cleanSupplier(req.body, id); const f = [...SUP_FIELDS, 'opening_balance'];
  run(`UPDATE suppliers SET ${f.map(k => k + '=?').join(',')} WHERE id=?`, ...f.map(k => o[k]), id);
  audit(req.user.username, 'update', 'supplier', id, { name: o.name }); res.json({ ok: true });
}));
app.delete('/api/suppliers/:id', need('admin'), wrap((req, res) => {
  const id = +req.params.id; const c = q1('SELECT * FROM suppliers WHERE id=?', id); if (!c) throw new HttpError(404, 'Supplier not found');
  const used = q1('SELECT (SELECT COUNT(*) FROM purchases WHERE supplier_id=?)+(SELECT COUNT(*) FROM purchase_payments WHERE supplier_id=?) n', id, id).n;
  if (used) { run('UPDATE suppliers SET active=0 WHERE id=?', id); audit(req.user.username, 'deactivate', 'supplier', id, { name: c.name }); return res.json({ deactivated: true }); }
  run('DELETE FROM suppliers WHERE id=?', id); audit(req.user.username, 'delete', 'supplier', id, { name: c.name }); res.json({ deleted: true });
}));
app.get('/api/suppliers/:id/ledger', wrap((req, res) => { const { from, to } = rangeFromQuery(req.query); const L = C.supplierLedger(req.params.id, from, to); if (!L) throw new HttpError(404, 'Supplier not found'); res.json({ ...L, from, to }); }));
app.get('/api/suppliers/:id/statement', wrap(async (req, res) => {
  const { from, to } = rangeFromQuery(req.query); const L = C.supplierLedger(req.params.id, from, to); if (!L) throw new HttpError(404, 'Supplier not found');
  await sendTable(req, res, { title: 'Supplier Ledger - ' + L.supplier.name, subtitle: from || to ? `Period: ${from ? U.fmtDate(from) : 'start'} to ${to ? U.fmtDate(to) : 'today'}` : 'All transactions', ...ledgerSpec(L, '', true) }, 'Supplier ' + L.supplier.name);
}));

// ----------------------------------------------------------------- products
const PRODUCT_SQL = `SELECT p.*,
 COALESCE((SELECT SUM(pi.qty) FROM purchase_items pi JOIN purchases pu ON pu.id=pi.purchase_id WHERE pi.product_id=p.id AND pu.status='active'),0) AS stock_in,
 COALESCE((SELECT SUM(ii.qty) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE ii.product_id=p.id AND i.status='active'),0) AS stock_out,
 COALESCE((SELECT SUM(qty) FROM stock_adjust WHERE product_id=p.id),0) AS adjustments,
 COALESCE((SELECT SUM(ii.taxable) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id WHERE ii.product_id=p.id AND i.status='active'),0) AS sales_value,
 COALESCE((SELECT SUM(pi.taxable) FROM purchase_items pi JOIN purchases pu ON pu.id=pi.purchase_id WHERE pi.product_id=p.id AND pu.status='active'),0) AS purchase_value
 FROM products p`;
const prodOut = p => ({ ...p, available: round2(p.opening_stock + p.stock_in - p.stock_out + p.adjustments) });
app.get('/api/products', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(p.name LIKE ? OR p.code LIKE ? OR p.hsn LIKE ?)'); p.push(like(req.query.q), like(req.query.q), like(req.query.q)); }
  if (!req.query.all) w.push('p.active=1');
  res.json(q(PRODUCT_SQL + ` WHERE ${w.join(' AND ')} ORDER BY p.name COLLATE NOCASE`, ...p).map(prodOut));
});
function cleanProduct(b) {
  const o = { name: s(b.name), code: s(b.code), hsn: s(b.hsn), unit: s(b.unit) || 'Meters', purchase_rate: round2(num(b.purchase_rate)), selling_rate: round2(num(b.selling_rate)), gst_rate: num(b.gst_rate), description: s(b.description), track_stock: b.track_stock ? 1 : 0, opening_stock: num(b.opening_stock) };
  if (!o.name) throw bad('Product name is required');
  if (o.hsn && !/^\d{4,8}$/.test(o.hsn)) throw bad('HSN code must be 4 to 8 digits');
  if (o.gst_rate < 0 || o.gst_rate > 40) throw bad('GST rate must be between 0 and 40');
  if (o.purchase_rate < 0 || o.selling_rate < 0) throw bad('Rates cannot be negative'); return o;
}
const PF = ['name', 'code', 'hsn', 'unit', 'purchase_rate', 'selling_rate', 'gst_rate', 'description', 'track_stock', 'opening_stock'];
app.post('/api/products', need('staff'), wrap((req, res) => {
  const o = cleanProduct(req.body);
  if (o.code && q1('SELECT id FROM products WHERE lower(code)=lower(?) AND active=1', o.code)) throw bad('Product code already exists');
  const r = run(`INSERT INTO products(${PF.join(',')}) VALUES(${PF.map(() => '?').join(',')})`, ...PF.map(k => o[k]));
  audit(req.user.username, 'create', 'product', r.lastInsertRowid, { name: o.name }); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/products/:id', need('staff'), wrap((req, res) => {
  const id = +req.params.id; const o = cleanProduct(req.body);
  if (o.code && q1('SELECT id FROM products WHERE lower(code)=lower(?) AND active=1 AND id<>?', o.code, id)) throw bad('Product code already exists');
  run(`UPDATE products SET ${PF.map(k => k + '=?').join(',')} WHERE id=?`, ...PF.map(k => o[k]), id);
  audit(req.user.username, 'update', 'product', id, { name: o.name }); res.json({ ok: true });
}));
app.delete('/api/products/:id', need('admin'), wrap((req, res) => {
  const id = +req.params.id; const used = q1('SELECT (SELECT COUNT(*) FROM invoice_items WHERE product_id=?)+(SELECT COUNT(*) FROM purchase_items WHERE product_id=?) n', id, id).n;
  if (used) { run('UPDATE products SET active=0 WHERE id=?', id); audit(req.user.username, 'deactivate', 'product', id, {}); return res.json({ deactivated: true }); }
  run('DELETE FROM stock_adjust WHERE product_id=?', id); run('DELETE FROM products WHERE id=?', id); audit(req.user.username, 'delete', 'product', id, {}); res.json({ deleted: true });
}));
app.post('/api/products/:id/adjust', need('staff'), wrap((req, res) => {
  const qty = num(req.body.qty); if (!qty) throw bad('Enter a quantity (use minus for stock out)');
  run('INSERT INTO stock_adjust(product_id,date,qty,reason,user) VALUES(?,?,?,?,?)', +req.params.id, isDate(req.body.date) ? req.body.date : todayStr(), qty, s(req.body.reason), req.user.username);
  audit(req.user.username, 'stock_adjust', 'product', +req.params.id, { qty, reason: s(req.body.reason) }); res.json({ ok: true });
}));

// ----------------------------------------------------------------- invoices
function loadInvoice(id) {
  C.autoAllocate();
  const i = q1(C.INV_BAL_SQL + ' WHERE i.id=?', id); if (!i) return null;
  C.decorateInvoice(i);
  i.items = q('SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY sno', id);
  i.receipts = q(`SELECT r.id, r.number, r.date, r.mode, a.amount FROM receipt_alloc a JOIN receipts r ON r.id=a.receipt_id WHERE a.invoice_id=? AND r.status='active' ORDER BY r.date, r.id`, id);
  i.notes = q("SELECT id, number, type, date, amount FROM notes WHERE invoice_id=? AND status='active'", id);
  return i;
}
function saveInvoice(id, b, user) {
  const S = getSettings();
  const cust = q1('SELECT * FROM customers WHERE id=?', b.customer_id); if (!cust) throw bad('Please select a customer');
  if (!isDate(b.date)) throw bad('Invoice date is required');
  const rawItems = (b.items || []).filter(it => s(it.description) || num(it.qty) || num(it.rate));
  if (!rawItems.length) throw bad('Add at least one product line');
  rawItems.forEach((it, i) => {
    if (!s(it.description)) throw bad(`Line ${i + 1}: description is required`);
    if (num(it.qty) <= 0) throw bad(`Line ${i + 1}: quantity must be greater than zero`);
    if (num(it.rate) < 0) throw bad(`Line ${i + 1}: rate cannot be negative`);
    if (num(it.disc_pct) < 0 || num(it.disc_pct) > 100) throw bad(`Line ${i + 1}: discount must be 0-100%`);
    if (num(it.gst_pct) < 0 || num(it.gst_pct) > 40) throw bad(`Line ${i + 1}: GST % must be 0-40`);
  });
  const stateCode = s(b.state_code) || cust.state_code || S.state_code;
  if (stateCode && !STATES[stateCode]) throw bad('Unknown state code');
  const taxMode = b.tax_mode === 'export_lut' ? 'export_lut' : 'auto';
  const calc = C.computeDoc(rawItems, { taxMode, partyStateCode: stateCode, companyStateCode: S.state_code });
  if (calc.total < 0) throw bad('Invoice total cannot be negative');
  const credit_days = cust.credit_days ?? (parseInt(S.default_terms_days) || 30);
  const due = isDate(b.due_date) ? b.due_date : U.addDays(b.date, credit_days);
  if (due < b.date) throw bad('Due date cannot be before invoice date');
  const challan = b.challan_id ? q1('SELECT * FROM challans WHERE id=?', b.challan_id) : null;
  const fields = {
    date: b.date, due_date: due, customer_id: cust.id, party_name: s(b.party_name) || cust.name, gstin: 'gstin' in b ? s(b.gstin).toUpperCase() : (cust.gstin || ''),
    billing_address: 'billing_address' in b ? s(b.billing_address) : cust.billing_address, shipping_address: 'shipping_address' in b ? s(b.shipping_address) : cust.shipping_address,
    state: s(b.state) || STATES[stateCode] || '', state_code: stateCode, broker: s(b.broker), challan_id: challan ? challan.id : null, challan_no: s(b.challan_no) || (challan ? challan.number : ''),
    eway_no: s(b.eway_no), transporter: s(b.transporter), transporter_id: s(b.transporter_id), vehicle_no: s(b.vehicle_no).toUpperCase(), tax_mode: taxMode, supply_type: calc.supply_type,
    subtotal: calc.subtotal, discount: calc.discount, taxable: calc.taxable, cgst: calc.cgst, sgst: calc.sgst, igst: calc.igst, round_off: calc.round_off, total: calc.total,
    amount_words: amountInWords(calc.total), notes: s(b.notes)
  };
  if (fields.gstin && !checkGstin(fields.gstin).valid) throw bad('Customer GSTIN is invalid');
  if (fields.eway_no && !/^\d{12}$/.test(fields.eway_no)) throw bad('E-Way bill number must be 12 digits');
  if (fields.transporter_id && !/^\d{2}[A-Z0-9]{13}$/i.test(fields.transporter_id) && !/^\d{15}$/.test(fields.transporter_id)) throw bad('Transporter ID should be a 15-character GSTIN-style ID');
  return tx(() => {
    // credit limit
    const sm = C.customerSummary(cust.id);
    let outstandingBefore = sm.outstanding;
    if (id) outstandingBefore -= q1('SELECT total FROM invoices WHERE id=? AND status=?', id, 'active')?.total || 0;
    if (cust.credit_limit > 0 && outstandingBefore + calc.total > cust.credit_limit && !b.force)
      throw new HttpError(409, `Credit limit exceeded: limit ${U.inr(cust.credit_limit)}, outstanding after this invoice ${U.inr(outstandingBefore + calc.total)}`, { code: 'CREDIT_LIMIT' });
    let invId = id, oldTotal = null;
    if (id) {
      const old = q1('SELECT * FROM invoices WHERE id=?', id);
      if (!old) throw new HttpError(404, 'Invoice not found'); if (old.status !== 'active') throw bad('Cancelled invoice cannot be edited');
      const settled = q1(`SELECT COALESCE((SELECT SUM(a.amount) FROM receipt_alloc a JOIN receipts r ON r.id=a.receipt_id WHERE a.invoice_id=? AND r.status='active'),0)
        + COALESCE((SELECT SUM(amount) FROM notes WHERE invoice_id=? AND status='active' AND type='credit'),0) v`, id, id).v;
      if (old.customer_id !== cust.id && settled > 0) throw bad('Customer cannot be changed because payments are already adjusted against this invoice');
      if (calc.total + 0.004 < settled) throw bad(`Invoice total (${U.inr(calc.total)}) cannot be less than amount already received/credited (${U.inr(settled)})`);
      oldTotal = old.total;
      const ks = Object.keys(fields);
      run(`UPDATE invoices SET ${ks.map(k => k + '=?').join(',')}, updated_at=CURRENT_TIMESTAMP WHERE id=?`, ...ks.map(k => fields[k]), id);
      run('DELETE FROM invoice_items WHERE invoice_id=?', id);
    } else {
      const fy = fyOf(b.date, parseInt(S.fy_start_month) || 4);
      const seq = q1('SELECT COALESCE(MAX(seq),0)+1 n FROM invoices WHERE fy=?', fy.label).n;
      const number = `${S.invoice_prefix}/${fy.label}/${String(seq).padStart(4, '0')}`;
      const ks = ['number', 'seq', 'fy', 'created_by', ...Object.keys(fields)], vs = [number, seq, fy.label, user, ...Object.values(fields)];
      invId = run(`INSERT INTO invoices(${ks.join(',')}) VALUES(${ks.map(() => '?').join(',')})`, ...vs).lastInsertRowid;
    }
    for (const it of calc.items)
      run('INSERT INTO invoice_items(invoice_id,sno,product_id,description,hsn,qty,unit,rate,disc_pct,gross,taxable,gst_pct,gst_amt,total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        invId, it.sno, it.product_id, it.description, it.hsn, it.qty, it.unit, it.rate, it.disc_pct, it.gross, it.taxable, it.gst_pct, it.gst_amt, it.total);
    if (challan) run("UPDATE challans SET invoice_id=?, status='Completed' WHERE id=?", invId, challan.id);
    audit(user, id ? 'update' : 'create', 'invoice', invId, { total: calc.total, old_total: oldTotal, customer: cust.name });
    C.autoAllocate(cust.id);
    return invId;
  });
}
app.get('/api/invoices', (req, res) => {
  C.autoAllocate();
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(i.number LIKE ? OR i.party_name LIKE ? OR i.challan_no LIKE ? OR i.gstin LIKE ?)'); p.push(like(req.query.q), like(req.query.q), like(req.query.q), like(req.query.q)); }
  if (s(req.query.customer_id)) { w.push('i.customer_id=?'); p.push(+req.query.customer_id); }
  if (s(req.query.status) && req.query.status !== 'all') { w.push('i.status=?'); p.push(req.query.status); }
  const { from, to } = rangeFromQuery(req.query);
  if (from) { w.push('i.date>=?'); p.push(from); } if (to) { w.push('i.date<=?'); p.push(to); }
  let rows = q(`SELECT * FROM (${C.INV_BAL_SQL}) i WHERE ${w.join(' AND ')} ORDER BY i.date DESC, i.id DESC LIMIT 1000`, ...p).map(i => C.decorateInvoice(i));
  if (s(req.query.pay_status)) rows = rows.filter(i => i.pay_status === req.query.pay_status);
  res.json(rows);
});
app.get('/api/invoices/next-number', (req, res) => {
  const S = getSettings(), fy = fyOf(isDate(req.query.date) ? req.query.date : todayStr(), parseInt(S.fy_start_month) || 4);
  res.json({ number: `${S.invoice_prefix}/${fy.label}/${String(q1('SELECT COALESCE(MAX(seq),0)+1 n FROM invoices WHERE fy=?', fy.label).n).padStart(4, '0')}` });
});
app.get('/api/invoices/:id', wrap((req, res) => { const i = loadInvoice(req.params.id); if (!i) throw new HttpError(404, 'Invoice not found'); res.json(i); }));
app.post('/api/invoices', need('staff'), wrap((req, res) => { const id = saveInvoice(null, req.body, req.user.username); res.json({ id, ...q1('SELECT number FROM invoices WHERE id=?', id) }); }));
app.put('/api/invoices/:id', need('staff'), wrap((req, res) => { saveInvoice(+req.params.id, req.body, req.user.username); res.json({ id: +req.params.id }); }));
app.post('/api/invoices/:id/cancel', need('admin'), wrap((req, res) => {
  const reason = s(req.body.reason); if (reason.length < 3) throw bad('Please enter a reason for cancellation');
  tx(() => {
    const i = q1('SELECT * FROM invoices WHERE id=?', req.params.id); if (!i) throw new HttpError(404, 'Invoice not found'); if (i.status === 'cancelled') throw bad('Already cancelled');
    const allocs = q('SELECT a.receipt_id, a.amount FROM receipt_alloc a JOIN receipts r ON r.id=a.receipt_id WHERE a.invoice_id=? AND r.status=\'active\'', i.id);
    run("UPDATE invoices SET status='cancelled', cancel_reason=?, cancelled_at=CURRENT_TIMESTAMP WHERE id=?", reason, i.id);
    run('DELETE FROM receipt_alloc WHERE invoice_id=?', i.id);
    run("UPDATE notes SET invoice_id=NULL WHERE invoice_id=?", i.id);
    if (i.challan_id) run("UPDATE challans SET invoice_id=NULL, status='Received' WHERE id=? AND invoice_id=?", i.challan_id, i.id);
    audit(req.user.username, 'cancel', 'invoice', i.id, { number: i.number, total: i.total, reason, released_receipts: allocs });
  });
  res.json({ ok: true });
}));
app.get('/api/invoices/:id/pdf', wrap((req, res) => {
  const i = loadInvoice(req.params.id); if (!i) throw new HttpError(404, 'Invoice not found');
  sendPdf(req, res, PDF.invoicePdf(i, i.items, getSettings(), s(req.query.copy) || 'original'), 'Invoice ' + i.number.replace(/\//g, '-'));
}));

app.post('/api/reallocate', wrap((req, res) => {
  C.autoAllocate();
  res.json({ ok: true });
}));

// ----------------------------------------------------------------- challans
function loadChallan(id) { const c = q1('SELECT * FROM challans WHERE id=?', id); if (c) c.taka = q('SELECT sno,taka_no,meters FROM challan_taka WHERE challan_id=? ORDER BY sno', id); return c; }
function saveChallan(id, b, user) {
  const S = getSettings();
  if (!isDate(b.date)) throw bad('Challan date is required');
  const cust = b.customer_id ? q1('SELECT * FROM customers WHERE id=?', b.customer_id) : null;
  const o = { date: b.date, customer_id: cust ? cust.id : null, party_name: s(b.party_name) || (cust ? cust.name : ''), address: s(b.address) || (cust ? cust.billing_address : ''), gstin: s(b.gstin).toUpperCase() || (cust ? cust.gstin : ''),
    agent: s(b.agent) || (cust ? cust.broker : ''), item_name: s(b.item_name), master_name: s(b.master_name), program: s(b.program), lot_no: s(b.lot_no), marka: s(b.marka), transport: s(b.transport), lr_no: s(b.lr_no), batch_no: s(b.batch_no), remark: s(b.remark) };
  if (!o.party_name) throw bad('Customer / Mill name is required');
  if (o.gstin && !checkGstin(o.gstin).valid) throw bad('GSTIN is invalid');
  const status = ['Sent', 'Received', 'Pending', 'Completed'].includes(b.status) ? b.status : 'Sent';
  const taka = (b.taka || []).filter(t => s(t.taka_no) || num(t.meters)).map((t, i) => ({ sno: i + 1, taka_no: s(t.taka_no), meters: round2(num(t.meters)) }));
  taka.forEach((t, i) => { if (t.meters <= 0) throw bad(`Taka row ${i + 1}: meters must be greater than zero`); });
  const seen = new Set(); for (const t of taka) { if (t.taka_no) { if (seen.has(t.taka_no.toLowerCase())) throw bad('Duplicate taka number in this challan: ' + t.taka_no); seen.add(t.taka_no.toLowerCase()); } }
  const tt = taka.length, tm = round2(taka.reduce((a, t) => a + t.meters, 0));
  return tx(() => {
    let cid = id;
    if (id) {
      if (!q1('SELECT id FROM challans WHERE id=?', id)) throw new HttpError(404, 'Challan not found');
      const ks = Object.keys(o);
      run(`UPDATE challans SET ${ks.map(k => k + '=?').join(',')}, status=?, total_taka=?, total_meters=? WHERE id=?`, ...ks.map(k => o[k]), status, tt, tm, id);
      run('DELETE FROM challan_taka WHERE challan_id=?', id);
    } else {
      const seq = q1('SELECT COALESCE(MAX(seq),0)+1 n FROM challans').n;
      const number = `${S.challan_prefix}-${String(seq).padStart(4, '0')}`;
      const ks = ['number', 'seq', 'created_by', 'status', 'total_taka', 'total_meters', ...Object.keys(o)];
      cid = run(`INSERT INTO challans(${ks.join(',')}) VALUES(${ks.map(() => '?').join(',')})`, number, seq, user, status, tt, tm, ...Object.values(o)).lastInsertRowid;
    }
    for (const t of taka) run('INSERT INTO challan_taka(challan_id,sno,taka_no,meters) VALUES(?,?,?,?)', cid, t.sno, t.taka_no, t.meters);
    audit(user, id ? 'update' : 'create', 'challan', cid, { taka: tt, meters: tm });
    return cid;
  });
}
app.get('/api/challans', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(number LIKE ? OR party_name LIKE ? OR lot_no LIKE ? OR marka LIKE ? OR item_name LIKE ? OR lr_no LIKE ? OR batch_no LIKE ?)'); for (let k = 0; k < 7; k++) p.push(like(req.query.q)); }
  if (s(req.query.status)) { w.push('status=?'); p.push(req.query.status); }
  if (s(req.query.customer_id)) { w.push('customer_id=?'); p.push(+req.query.customer_id); }
  const { from, to } = rangeFromQuery(req.query); if (from) { w.push('date>=?'); p.push(from); } if (to) { w.push('date<=?'); p.push(to); }
  res.json(q(`SELECT c.*, (SELECT number FROM invoices WHERE id=c.invoice_id) invoice_no FROM challans c WHERE ${w.join(' AND ')} ORDER BY date DESC, id DESC LIMIT 1000`.replace(/\b(number|party_name|lot_no|marka|item_name|lr_no|batch_no|status|customer_id|date)\b(?=[ <>=]|\sLIKE)/g, m => 'c.' + m).replace('c.c.', 'c.'), ...p));
});
app.get('/api/challans/:id', wrap((req, res) => { const c = loadChallan(req.params.id); if (!c) throw new HttpError(404, 'Challan not found'); res.json(c); }));
app.post('/api/challans', need('staff'), wrap((req, res) => { const id = saveChallan(null, req.body, req.user.username); res.json({ id, ...q1('SELECT number FROM challans WHERE id=?', id) }); }));
app.put('/api/challans/:id', need('staff'), wrap((req, res) => { saveChallan(+req.params.id, req.body, req.user.username); res.json({ ok: true }); }));
app.put('/api/challans/:id/status', need('staff'), wrap((req, res) => {
  if (!['Sent', 'Received', 'Pending', 'Completed'].includes(req.body.status)) throw bad('Invalid status');
  run('UPDATE challans SET status=? WHERE id=?', req.body.status, +req.params.id); audit(req.user.username, 'status', 'challan', +req.params.id, { status: req.body.status }); res.json({ ok: true });
}));
app.delete('/api/challans/:id', need('admin'), wrap((req, res) => {
  const c = q1('SELECT * FROM challans WHERE id=?', +req.params.id); if (!c) throw new HttpError(404, 'Challan not found');
  if (c.invoice_id) throw bad('This challan is linked to an invoice and cannot be deleted');
  run('DELETE FROM challans WHERE id=?', c.id); audit(req.user.username, 'delete', 'challan', c.id, { number: c.number, taka: c.total_taka, meters: c.total_meters }); res.json({ ok: true });
}));
app.get('/api/challans/:id/pdf', wrap((req, res) => { const c = loadChallan(req.params.id); if (!c) throw new HttpError(404, 'Challan not found'); sendPdf(req, res, PDF.challanPdf(c, c.taka, getSettings()), 'Challan ' + c.number); }));

// ----------------------------------------------------------------- receipts & notes
const MODES = ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'];
app.get('/api/receipts', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(r.number LIKE ? OR c.name LIKE ? OR r.txn_id LIKE ? OR r.cheque_no LIKE ?)'); for (let k = 0; k < 4; k++) p.push(like(req.query.q)); }
  if (s(req.query.customer_id)) { w.push('r.customer_id=?'); p.push(+req.query.customer_id); }
  if (s(req.query.status) && req.query.status !== 'all') { w.push('r.status=?'); p.push(req.query.status); }
  const { from, to } = rangeFromQuery(req.query); if (from) { w.push('r.date>=?'); p.push(from); } if (to) { w.push('r.date<=?'); p.push(to); }
  res.json(q(`SELECT r.*, c.name customer_name, (SELECT group_concat(i.number, ', ') FROM receipt_alloc a JOIN invoices i ON i.id=a.invoice_id WHERE a.receipt_id=r.id) invoices
    FROM receipts r JOIN customers c ON c.id=r.customer_id WHERE ${w.join(' AND ')} ORDER BY r.date DESC, r.id DESC LIMIT 1000`, ...p));
});
function loadReceipt(id) {
  const r = q1('SELECT r.*, c.name customer_name FROM receipts r JOIN customers c ON c.id=r.customer_id WHERE r.id=?', id); if (!r) return null;
  r.allocs = q('SELECT a.invoice_id, a.amount, i.number, i.date FROM receipt_alloc a JOIN invoices i ON i.id=a.invoice_id WHERE a.receipt_id=? ORDER BY i.date, i.id', id); return r;
}
app.get('/api/receipts/:id', wrap((req, res) => { const r = loadReceipt(req.params.id); if (!r) throw new HttpError(404, 'Receipt not found'); res.json(r); }));
app.post('/api/receipts', need('staff'), wrap((req, res) => {
  const b = req.body, S = getSettings();
  const cust = q1('SELECT * FROM customers WHERE id=?', b.customer_id); if (!cust) throw bad('Please select a customer');
  if (!isDate(b.date)) throw bad('Receipt date is required');
  const amount = round2(num(b.amount)); if (amount <= 0) throw bad('Payment amount must be greater than zero');
  if (!MODES.includes(b.mode)) throw bad('Select a payment mode');
  if (b.mode === 'Cheque' && !s(b.cheque_no)) throw bad('Cheque number is required for cheque payments');
  const allocs = (b.allocations || []).filter(a => num(a.amount) > 0).map(a => ({ invoice_id: +a.invoice_id, amount: round2(num(a.amount)) }));
  const id = tx(() => {
    const total = round2(allocs.reduce((t, a) => t + a.amount, 0));
    if (total > amount + 0.004) throw bad('Amount adjusted against invoices exceeds the payment amount');
    const seenInv = new Set();
    for (const a of allocs) {
      if (seenInv.has(a.invoice_id)) throw bad('Same invoice selected twice'); seenInv.add(a.invoice_id);
      const inv = C.invoicesWithBalance('id=?', a.invoice_id)[0];
      if (!inv || inv.customer_id !== cust.id || inv.status !== 'active') throw bad('Invalid invoice selected');
      if (a.amount > inv.balance + 0.004) throw bad(`Invoice ${inv.number}: amount ${U.inr(a.amount)} is more than balance ${U.inr(inv.balance)}`);
    }
    const seq = q1('SELECT COALESCE(MAX(seq),0)+1 n FROM receipts').n;
    const number = `${S.receipt_prefix}-${String(seq).padStart(4, '0')}`;
    const rid = run('INSERT INTO receipts(number,seq,date,customer_id,amount,mode,bank,txn_id,cheque_no,remarks,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      number, seq, b.date, cust.id, amount, b.mode, s(b.bank), s(b.txn_id), s(b.cheque_no), s(b.remarks), req.user.username).lastInsertRowid;
    for (const a of allocs) run('INSERT INTO receipt_alloc(receipt_id,invoice_id,amount) VALUES(?,?,?)', rid, a.invoice_id, a.amount);
    audit(req.user.username, 'create', 'receipt', rid, { number, amount, customer: cust.name, allocations: allocs }); return rid;
  });
  C.autoAllocate(cust.id);
  res.json({ id, ...q1('SELECT number FROM receipts WHERE id=?', id) });
}));
app.post('/api/receipts/:id/cancel', need('admin'), wrap((req, res) => {
  const reason = s(req.body.reason); if (reason.length < 3) throw bad('Please enter a reason');
  const r = q1('SELECT * FROM receipts WHERE id=?', req.params.id); if (!r) throw new HttpError(404, 'Receipt not found'); if (r.status === 'cancelled') throw bad('Already cancelled');
  run("UPDATE receipts SET status='cancelled', cancel_reason=? WHERE id=?", reason, r.id); audit(req.user.username, 'cancel', 'receipt', r.id, { number: r.number, amount: r.amount, reason });
  C.autoAllocate(r.customer_id);
  res.json({ ok: true });
}));
app.get('/api/receipts/:id/pdf', wrap((req, res) => {
  const r = loadReceipt(req.params.id); if (!r) throw new HttpError(404, 'Receipt not found');
  const c = C.customerSummary(r.customer_id); sendPdf(req, res, PDF.receiptPdf(r, r.allocs, c, c.outstanding, getSettings()), 'Receipt ' + r.number);
}));
app.get('/api/open-invoices/:customerId', (req, res) => res.json(C.invoicesWithBalance("customer_id=? AND status='active'", req.params.customerId).filter(i => i.balance > 0.004)));

app.get('/api/notes', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.customer_id)) { w.push('n.customer_id=?'); p.push(+req.query.customer_id); }
  if (s(req.query.type)) { w.push('n.type=?'); p.push(req.query.type); }
  res.json(q(`SELECT n.*, c.name customer_name, i.number invoice_no FROM notes n JOIN customers c ON c.id=n.customer_id LEFT JOIN invoices i ON i.id=n.invoice_id WHERE ${w.join(' AND ')} ORDER BY n.date DESC, n.id DESC LIMIT 500`, ...p));
});
app.post('/api/notes', need('staff'), wrap((req, res) => {
  const b = req.body, S = getSettings();
  const cust = q1('SELECT * FROM customers WHERE id=?', b.customer_id); if (!cust) throw bad('Please select a customer');
  if (!['credit', 'debit'].includes(b.type)) throw bad('Select credit or debit note');
  if (!isDate(b.date)) throw bad('Date is required');
  const amount = round2(num(b.amount)); if (amount <= 0) throw bad('Amount must be greater than zero');
  const gp = Math.max(0, Math.min(40, num(b.gst_pct)));
  let inv = null; if (b.invoice_id) { inv = q1('SELECT * FROM invoices WHERE id=? AND customer_id=? AND status=\'active\'', b.invoice_id, cust.id); if (!inv) throw bad('Invalid invoice reference'); }
  const taxable = round2(amount / (1 + gp / 100)), tax = round2(amount - taxable);
  const intra = C.supplyType('auto', cust.state_code, S.state_code) === 'intra';
  const cgst = intra ? round2(tax / 2) : 0, sgst = intra ? round2(tax - cgst) : 0, igst = intra ? 0 : tax;
  const id = tx(() => {
    const prefix = b.type === 'credit' ? S.credit_note_prefix : S.debit_note_prefix;
    const n = q1('SELECT COUNT(*)+1 n FROM notes WHERE type=?', b.type).n;
    const number = `${prefix}-${String(n).padStart(4, '0')}`;
    const r = run('INSERT INTO notes(number,type,date,customer_id,invoice_id,amount,taxable,cgst,sgst,igst,gst_pct,reason,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      number, b.type, b.date, cust.id, inv ? inv.id : null, amount, taxable, cgst, sgst, igst, gp, s(b.reason), req.user.username);
    audit(req.user.username, 'create', 'note', r.lastInsertRowid, { number, type: b.type, amount, customer: cust.name }); return r.lastInsertRowid;
  });
  res.json({ id });
}));
app.post('/api/notes/:id/cancel', need('admin'), wrap((req, res) => {
  const reason = s(req.body.reason); if (reason.length < 3) throw bad('Please enter a reason');
  const n = q1('SELECT * FROM notes WHERE id=?', req.params.id); if (!n) throw new HttpError(404, 'Note not found');
  run("UPDATE notes SET status='cancelled' WHERE id=?", n.id); audit(req.user.username, 'cancel', 'note', n.id, { number: n.number, reason }); res.json({ ok: true });
}));

// ----------------------------------------------------------------- purchases
app.get('/api/purchases', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.q)) { w.push('(p.bill_no LIKE ? OR s.name LIKE ?)'); p.push(like(req.query.q), like(req.query.q)); }
  if (s(req.query.supplier_id)) { w.push('p.supplier_id=?'); p.push(+req.query.supplier_id); }
  const { from, to } = rangeFromQuery(req.query); if (from) { w.push('p.date>=?'); p.push(from); } if (to) { w.push('p.date<=?'); p.push(to); }
  res.json(q(`SELECT p.*, s.name supplier_name, COALESCE((SELECT SUM(amount) FROM purchase_payments WHERE purchase_id=p.id AND status='active'),0) paid
    FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE ${w.join(' AND ')} ORDER BY p.date DESC, p.id DESC LIMIT 1000`, ...p));
});
app.get('/api/purchases/:id', wrap((req, res) => {
  const p = q1('SELECT p.*, s.name supplier_name FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE p.id=?', req.params.id); if (!p) throw new HttpError(404, 'Bill not found');
  p.items = q('SELECT * FROM purchase_items WHERE purchase_id=?', p.id); res.json(p);
}));
app.post('/api/purchases', need('staff'), wrap((req, res) => {
  const b = req.body, S = getSettings();
  const sup = q1('SELECT * FROM suppliers WHERE id=?', b.supplier_id); if (!sup) throw bad('Select a supplier');
  if (!s(b.bill_no)) throw bad('Supplier bill number is required'); if (!isDate(b.date)) throw bad('Bill date is required');
  const items = (b.items || []).filter(it => s(it.description) || num(it.qty));
  if (!items.length) throw bad('Add at least one item');
  items.forEach((it, i) => { if (!s(it.description)) throw bad(`Line ${i + 1}: description required`); if (num(it.qty) <= 0) throw bad(`Line ${i + 1}: quantity must be greater than zero`); if (num(it.rate) < 0) throw bad(`Line ${i + 1}: invalid rate`); });
  const calc = C.computeDoc(items.map(i => ({ ...i, disc_pct: 0 })), { taxMode: 'auto', partyStateCode: sup.state_code, companyStateCode: S.state_code });
  if (q1("SELECT id FROM purchases WHERE supplier_id=? AND lower(bill_no)=lower(?) AND status='active'", sup.id, s(b.bill_no))) throw bad('This bill number is already entered for this supplier');
  const id = tx(() => {
    const r = run('INSERT INTO purchases(bill_no,date,due_date,supplier_id,taxable,cgst,sgst,igst,round_off,total,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      s(b.bill_no), b.date, isDate(b.due_date) ? b.due_date : null, sup.id, calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.round_off, calc.total, s(b.notes), req.user.username);
    for (const it of calc.items) run('INSERT INTO purchase_items(purchase_id,product_id,description,hsn,qty,unit,rate,taxable,gst_pct,gst_amt,total) VALUES(?,?,?,?,?,?,?,?,?,?,?)', r.lastInsertRowid, it.product_id, it.description, it.hsn, it.qty, it.unit, it.rate, it.taxable, it.gst_pct, it.gst_amt, it.total);
    audit(req.user.username, 'create', 'purchase', r.lastInsertRowid, { bill_no: b.bill_no, total: calc.total, supplier: sup.name }); return r.lastInsertRowid;
  });
  res.json({ id });
}));
app.post('/api/purchases/:id/cancel', need('admin'), wrap((req, res) => {
  const reason = s(req.body.reason); if (reason.length < 3) throw bad('Please enter a reason');
  const p = q1('SELECT * FROM purchases WHERE id=?', req.params.id); if (!p) throw new HttpError(404, 'Bill not found');
  run("UPDATE purchases SET status='cancelled' WHERE id=?", p.id); audit(req.user.username, 'cancel', 'purchase', p.id, { bill_no: p.bill_no, reason }); res.json({ ok: true });
}));
app.get('/api/purchase-payments', (req, res) => {
  const w = ['1=1'], p = [];
  if (s(req.query.supplier_id)) { w.push('pp.supplier_id=?'); p.push(+req.query.supplier_id); }
  res.json(q(`SELECT pp.*, s.name supplier_name, pu.bill_no FROM purchase_payments pp JOIN suppliers s ON s.id=pp.supplier_id LEFT JOIN purchases pu ON pu.id=pp.purchase_id WHERE ${w.join(' AND ')} ORDER BY pp.date DESC, pp.id DESC LIMIT 500`, ...p));
});
app.post('/api/purchase-payments', need('staff'), wrap((req, res) => {
  const b = req.body; const sup = q1('SELECT * FROM suppliers WHERE id=?', b.supplier_id); if (!sup) throw bad('Select a supplier');
  if (!isDate(b.date)) throw bad('Date is required'); const amount = round2(num(b.amount)); if (amount <= 0) throw bad('Amount must be greater than zero');
  if (!MODES.includes(b.mode)) throw bad('Select a payment mode');
  const r = run('INSERT INTO purchase_payments(date,supplier_id,purchase_id,amount,mode,reference,remarks,created_by) VALUES(?,?,?,?,?,?,?,?)', b.date, sup.id, b.purchase_id || null, amount, b.mode, s(b.reference), s(b.remarks), req.user.username);
  audit(req.user.username, 'create', 'purchase_payment', r.lastInsertRowid, { supplier: sup.name, amount }); res.json({ id: r.lastInsertRowid });
}));
app.post('/api/purchase-payments/:id/cancel', need('admin'), wrap((req, res) => {
  const reason = s(req.body.reason); if (reason.length < 3) throw bad('Please enter a reason');
  run("UPDATE purchase_payments SET status='cancelled' WHERE id=?", req.params.id); audit(req.user.username, 'cancel', 'purchase_payment', +req.params.id, { reason }); res.json({ ok: true });
}));

// ----------------------------------------------------------------- outstanding, dashboard, reports
app.get('/api/outstanding', (req, res) => {
  let rows = C.allCustomerSummaries('c.active=1');
  if (s(req.query.q)) { const t = s(req.query.q).toLowerCase(); rows = rows.filter(c => (c.name + ' ' + (c.mobile || '') + ' ' + (c.gstin || '')).toLowerCase().includes(t)); }
  if (s(req.query.status)) rows = rows.filter(c => c.pay_status === req.query.status);
  if (!req.query.all) rows = rows.filter(c => Math.abs(c.outstanding) > 0.004 || c.invoiced > 0);
  res.json(rows);
});
app.get('/api/dashboard', (req, res) => {
  const S = getSettings(), today = todayStr(), fyq = s(req.query.fy);
  let from = '', to = '';
  if (fyq && fyq !== 'all') { const y = parseInt('20' + fyq.slice(0, 2)); const sm = parseInt(S.fy_start_month) || 4; from = `${y}-${String(sm).padStart(2, '0')}-01`; to = U.addDays(`${y + 1}-${String(sm).padStart(2, '0')}-01`, -1); }
  const ri = rangeSql(from, to);
  function rangeSql(f, t) { const w = [], p = []; if (f) { w.push('date>=?'); p.push(f); } if (t) { w.push('date<=?'); p.push(t); } return { sql: w.length ? ' AND ' + w.join(' AND ') : '', p }; }
  const sales = q1(`SELECT COALESCE(SUM(total),0) total, COALESCE(SUM(cgst+sgst+igst),0) gst, COUNT(*) n FROM invoices WHERE status='active'${ri.sql}`, ...ri.p);
  const purchase = q1(`SELECT COALESCE(SUM(total),0) total FROM purchases WHERE status='active'${ri.sql}`, ...ri.p);
  const received = q1(`SELECT COALESCE(SUM(amount),0) v FROM receipts WHERE status='active'${ri.sql}`, ...ri.p).v;
  const ms = today.slice(0, 7);
  const custs = C.allCustomerSummaries('c.active=1'), sups = C.allSupplierSummaries('s.active=1');
  const openInv = C.invoicesWithBalance("status='active'").filter(i => i.balance > 0.004);
  const months = []; { const t = new Date(); for (let k = 11; k >= 0; k--) { const d = new Date(t.getFullYear(), t.getMonth() - k, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); } }
  const series = (sql) => { const m = Object.fromEntries(q(sql).map(r => [r.m, r.v])); return months.map(k => round2(m[k] || 0)); };
  res.json({
    fy: fyq || 'all',
    total_sales: round2(sales.total), invoice_count: sales.n, total_purchase: round2(purchase.total),
    receivables: round2(custs.filter(c => c.outstanding > 0).reduce((a, c) => a + c.outstanding, 0)),
    payables: round2(sups.filter(c => c.outstanding > 0).reduce((a, c) => a + c.outstanding, 0)),
    today_sales: round2(q1("SELECT COALESCE(SUM(total),0) v FROM invoices WHERE status='active' AND date=?", today).v),
    month_sales: round2(q1("SELECT COALESCE(SUM(total),0) v FROM invoices WHERE status='active' AND substr(date,1,7)=?", ms).v),
    customers: custs.length, suppliers: sups.length,
    pending_invoices: openInv.length, overdue_amount: round2(openInv.filter(i => i.overdue_days > 0).reduce((a, i) => a + i.balance, 0)),
    total_received: round2(received), gst_collected: round2(sales.gst),
    challans: q1(`SELECT COUNT(*) n FROM challans WHERE 1=1${ri.sql}`, ...ri.p).n,
    recent_invoices: C.invoicesWithBalance("1=1").reverse().slice(0, 8),
    recent_receipts: q('SELECT r.id, r.number, r.date, r.amount, r.mode, r.status, c.name customer FROM receipts r JOIN customers c ON c.id=r.customer_id ORDER BY r.id DESC LIMIT 8'),
    charts: {
      months, sales: series("SELECT substr(date,1,7) m, SUM(total) v FROM invoices WHERE status='active' GROUP BY 1"),
      purchases: series("SELECT substr(date,1,7) m, SUM(total) v FROM purchases WHERE status='active' GROUP BY 1"),
      collections: series("SELECT substr(date,1,7) m, SUM(amount) v FROM receipts WHERE status='active' GROUP BY 1"),
      outstanding: custs.filter(c => c.outstanding > 0.004).sort((a, b) => b.outstanding - a.outstanding).slice(0, 10).map(c => ({ name: c.name, value: c.outstanding })),
      customer_sales: q(`SELECT party_name name, SUM(total) value FROM invoices WHERE status='active'${ri.sql} GROUP BY customer_id ORDER BY value DESC LIMIT 8`, ...ri.p)
    }
  });
});
app.get('/api/reports', (req, res) => res.json(reportList()));
app.get('/api/reports/:key', wrap(async (req, res) => {
  const { from, to } = rangeFromQuery(req.query);
  let spec; try { spec = runReport(req.params.key, { from, to, customer_id: s(req.query.customer_id), supplier_id: s(req.query.supplier_id) }); } catch (e) { throw bad(e.message); }
  if (!spec) throw new HttpError(404, 'Unknown report');
  await sendTable(req, res, spec, spec.title.replace(/[^\w ]/g, ''));
}));

// ----------------------------------------------------------------- backup
const BK_DIR = process.env.VERCEL ? '/tmp/backups' : path.join(__dirname, 'backups');
function makeBackup(tag = '') {
  try { fs.mkdirSync(BK_DIR, { recursive: true }); } catch (e) {}
  const t = new Date(); const stamp = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}_${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
  const file = path.join(BK_DIR, `billing-${stamp}${tag}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const all = fs.readdirSync(BK_DIR).filter(f => f.endsWith('.db')).sort();
  while (all.length > 30) fs.unlinkSync(path.join(BK_DIR, all.shift()));
  return file;
}
app.get('/api/backups', need('admin'), (req, res) => { try { fs.mkdirSync(BK_DIR, { recursive: true }); } catch (e) {} res.json((fs.existsSync(BK_DIR) ? fs.readdirSync(BK_DIR) : []).filter(f => f.endsWith('.db')).sort().reverse().map(f => ({ name: f, size: fs.statSync(path.join(BK_DIR, f)).size }))); });
app.post('/api/backups', need('admin'), wrap((req, res) => { const f = makeBackup('-manual'); audit(req.user.username, 'backup', 'database', null, { file: path.basename(f) }); res.json({ file: path.basename(f) }); }));
app.get('/api/backups/download', need('admin'), wrap((req, res) => {
  const f = makeBackup('-download'); res.download(f, 'MaaKrupa-backup-' + todayStr() + '.db', () => { try { fs.unlinkSync(f); } catch (e) {} });
}));
app.get('/api/backups/:name', need('admin'), wrap((req, res) => {
  const n = path.basename(req.params.name); const f = path.join(BK_DIR, n); if (!fs.existsSync(f)) throw new HttpError(404, 'Not found'); res.download(f);
}));

// ----------------------------------------------------------------- static & errors
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true }));
app.use((err, req, res, next) => {
  if (res.headersSent) return;
  let status = err.status || 500, msg = err.message;
  if (/UNIQUE constraint failed/.test(msg || '')) { status = 409; msg = 'This record already exists (duplicate value).'; }
  else if (/FOREIGN KEY/.test(msg || '')) { status = 409; msg = 'This record is used elsewhere and cannot be changed this way.'; }
  else if (status === 500) console.error(err);
  res.status(status).json({ error: msg, ...(err.extra || {}) });
});

// daily auto backup
try { const today = todayStr(); if (!fs.existsSync(BK_DIR) || !fs.readdirSync(BK_DIR).some(f => f.startsWith('billing-' + today))) makeBackup('-auto'); } catch (e) {}
setInterval(() => { try { makeBackup('-auto'); } catch (e) {} }, 24 * 3600 * 1000).unref();

try { C.autoAllocate(); } catch (e) {}

module.exports = app;

if (!process.env.VERCEL) {
  const { ensureDb } = require('./db');
  ensureDb().then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
      console.log('\n  MAA KRUPA CREATION - Billing Software is running');
      console.log(`  Open on this computer :  http://localhost:${PORT}`);
      ips.forEach(ip => console.log(`  Open from phone/tablet:  http://${ip}:${PORT}   (same Wi-Fi)`));
      console.log('  Keep this window open while using the software.\n');
    });
  });
}
