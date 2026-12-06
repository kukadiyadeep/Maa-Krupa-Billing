/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = n => '₹ ' + fmt(n);
const qty = n => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const dmy = d => d ? d.split('-').reverse().join('-') : '';
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const chip = s => `<span class="chip ${esc(s)}">${esc(s)}</span>`;
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
let ME = null, SET = {}, STATES = {};
const charts = [];

async function api(path, o = {}) {
  const opt = { method: o.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (o.body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(o.body); }
  let r;
  try { r = await fetch('/api/' + path, opt); } catch (e) { throw new Error('Cannot reach the billing server. Is the black server window still open?'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { showLogin(); throw new Error('Session expired. Please login again.'); }
  if (!r.ok) { const e = new Error(data.error || 'Request failed'); e.data = data; e.status = r.status; throw e; }
  return data;
}
const post = (p, body) => api(p, { method: 'POST', body });
const put = (p, body) => api(p, { method: 'PUT', body });
const del = p => api(p, { method: 'DELETE' });
function qs(o) { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v !== undefined && v !== null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; }

function toast(msg, type = '') { const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'bad' ? 6000 : 3000); }
const fail = e => toast(e.message || String(e), 'bad');
async function guard(fn) { try { return await fn(); } catch (e) { fail(e); } }

function modal({ title, body, size = '', onClose }) {
  const ov = document.createElement('div'); ov.className = 'ov';
  ov.innerHTML = `<div class="dlg ${size}"><div class="dlg-h"><h3>${esc(title)}</h3><button class="x" aria-label="Close">&times;</button></div><div class="dlg-b">${body}</div></div>`;
  const close = () => { ov.remove(); onClose && onClose(); };
  $('.x', ov).onclick = close;
  ov.addEventListener('mousedown', e => { if (e.target === ov && !ov.dataset.sticky) close(); });
  $('#modals').appendChild(ov);
  return { el: $('.dlg-b', ov), close, ov };
}
function confirmBox(msg, okLabel = 'Yes, continue') {
  return new Promise(res => {
    const m = modal({ title: 'Please confirm', body: `<p>${esc(msg)}</p><div class="formfoot"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1">${esc(okLabel)}</button></div>`, onClose: () => res(false) });
    $$('[data-x]', m.el).forEach(b => b.onclick = () => { const v = b.dataset.x === '1'; m.ov.remove(); res(v); });
  });
}
function askReason(title, label = 'Reason') {
  return new Promise(res => {
    const m = modal({ title, body: `<label class="f"><span>${esc(label)} (required)</span><textarea id="rsn" autofocus></textarea></label><div class="formfoot"><button class="btn" data-x="0">Back</button><button class="btn danger" data-x="1">Confirm</button></div>`, onClose: () => res(null) });
    $$('[data-x]', m.el).forEach(b => b.onclick = () => { const v = $('#rsn', m.el).value.trim(); if (b.dataset.x === '1' && v.length < 3) { toast('Please enter a reason', 'bad'); return; } m.ov.remove(); res(b.dataset.x === '1' ? v : null); });
  });
}

/* ---------- form builders ---------- */
const attrs = o => Object.entries(o || {}).map(([k, v]) => v === true ? k : `${k}="${esc(v)}"`).join(' ');
function inp(label, name, val = '', o = {}) { return `<label class="f ${o.cls || ''}"><span>${label}${o.req ? ' <b>*</b>' : ''}</span><input name="${name}" type="${o.type || 'text'}" value="${esc(val)}" ${attrs(o.a)}></label>`; }
function sel(label, name, opts, val = '', o = {}) {
  const options = opts.map(x => Array.isArray(x) ? x : [x, x]).map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `<label class="f ${o.cls || ''}"><span>${label}${o.req ? ' <b>*</b>' : ''}</span><select name="${name}" ${attrs(o.a)}>${options}</select></label>`;
}
function area(label, name, val = '', o = {}) { return `<label class="f ${o.cls || ''}"><span>${label}${o.req ? ' <b>*</b>' : ''}</span><textarea name="${name}" ${attrs(o.a)}>${esc(val)}</textarea></label>`; }
function formObj(root) {
  const o = {};
  $$('[name]', root).forEach(el => { if (el.type === 'checkbox') o[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value; });
  return o;
}
function table(cols, rows, o = {}) {
  if (!rows.length) return `<div class="tw"><div class="empty">${o.empty || 'No records found.'}</div></div>`;
  return `<div class="tw"><table><thead><tr>${cols.map(c => `<th class="${c.cls || ''}">${c.h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="${o.rowCls ? o.rowCls(r) : ''}">${cols.map(c => `<td class="${c.cls || ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}${o.foot || ''}</tbody></table></div>`;
}
const units = () => (SET.units || 'Meters,Pieces,Kg').split(',').map(x => x.trim()).filter(Boolean);
const gstRates = () => (SET.gst_rates || '0,5,12,18').split(',').map(x => x.trim()).filter(Boolean);
const stateOpts = () => [['', '-- Select state --'], ...Object.entries(STATES).map(([c, n]) => [c, `${c} - ${n}`])];
const can = role => ({ viewer: 1, staff: 2, admin: 3 }[ME.role] >= { viewer: 1, staff: 2, admin: 3 }[role]);
const rangeOpts = [['this_month', 'This Month'], ['last_month', 'Last Month'], ['this_year', 'This Financial Year'], ['all', 'All Dates'], ['custom', 'Custom Range']];
function rangeBar(prefix = 'rg', def = 'this_month') {
  return `<select id="${prefix}Sel">${rangeOpts.map(([v, l]) => `<option value="${v}" ${v === def ? 'selected' : ''}>${l}</option>`).join('')}</select>
  <span id="${prefix}Custom" class="${def === 'custom' ? '' : 'hidden'}" style="display:inline-flex;gap:6px"><input type="date" id="${prefix}From"><input type="date" id="${prefix}To"></span>`;
}
function rangeParams(prefix = 'rg') {
  const v = $('#' + prefix + 'Sel').value;
  if (v === 'all') return {};
  if (v === 'custom') return { range: 'custom', from: $('#' + prefix + 'From').value, to: $('#' + prefix + 'To').value };
  return { range: v };
}
function bindRange(prefix, fn) {
  $('#' + prefix + 'Sel').onchange = () => { $('#' + prefix + 'Custom').classList.toggle('hidden', $('#' + prefix + 'Sel').value !== 'custom'); if ($('#' + prefix + 'Sel').value !== 'custom') fn(); };
  $('#' + prefix + 'From').onchange = $('#' + prefix + 'To').onchange = fn;
}
function pdfModal(url, title = 'Preview') {
  const m = modal({ title, size: 'xl', body: `<div class="bar"><a class="btn primary" href="${url}${url.includes('?') ? '&' : '?'}download=1">Download PDF</a><a class="btn" target="_blank" href="${url}">Open / Print in new tab</a></div><iframe class="pdf" src="${url}"></iframe>` });
  return m;
}
function waNumber(p) { let d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d; }
function openWhatsApp(phone, text) { window.open(`https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`, '_blank'); }
function destroyCharts() { while (charts.length) charts.pop().destroy(); }

/* ---------- actions (event delegation) ---------- */
const ACTIONS = {};
const act = (name, fn) => { ACTIONS[name] = fn; };
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const f = ACTIONS[a.dataset.act];
  if (f) { e.preventDefault(); Promise.resolve(f(a.dataset, a, e)).catch(fail); }
});
act('menu', () => $('#side').classList.toggle('open'));
act('logout', async () => { await post('logout', {}).catch(() => {}); ME = null; showLogin(); });

/* ---------- router ---------- */
const ROUTES = [];
const route = (re, title, fn, nav) => ROUTES.push({ re, title, fn, nav });
const NAV = [
  ['', 'Dashboard', '#/'], ['grp', 'Sales'], ['', 'Invoices', '#/invoices'], ['', 'Mill Challans', '#/challans'], ['', 'Payment Receipts', '#/receipts'], ['', 'Credit / Debit Notes', '#/notes'],
  ['grp', 'Customers'], ['', 'Customers', '#/customers'], ['', 'Outstanding', '#/outstanding'], ['', 'Statements', '#/statements'],
  ['grp', 'Purchase & Stock'], ['', 'Products & Stock', '#/products'], ['', 'Suppliers', '#/suppliers'], ['', 'Purchase Bills', '#/purchases'],
  ['grp', 'Analysis'], ['', 'Reports', '#/reports'], ['admin', 'Settings', '#/settings']
];
function buildNav() {
  $('#nav').innerHTML = NAV.filter(n => n[0] !== 'admin' || ME.role === 'admin').map(n => n[0] === 'grp' ? `<div class="grp">${n[1]}</div>` : `<a href="${n[2]}" data-h="${n[2]}">${n[1]}</a>`).join('');
}
async function router() {
  if (!ME) return;
  destroyCharts();
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  $('#side').classList.remove('open');
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (m) {
      $('#pageTitle').textContent = r.title;
      $$('#nav a').forEach(a => { const t = a.dataset.h.replace('#', ''); a.classList.toggle('on', t === '/' ? path === '/' : path === t || path.startsWith(t + '/')); });
      $('#view').innerHTML = '<div class="empty">Loading...</div>';
      try { await r.fn(m.slice(1), params); } catch (e) { $('#view').innerHTML = `<div class="banner">${esc(e.message)}</div>`; }
      window.scrollTo(0, 0);
      return;
    }
  }
  $('#view').innerHTML = '<div class="empty">Page not found.</div>';
}
window.addEventListener('hashchange', router);
const go = h => { if (location.hash === h) router(); else location.hash = h; };

/* ---------- auth / boot ---------- */
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#loginForm').password.value = ''; }
async function startApp(info) {
  ME = info.user;
  const [s, meta] = await Promise.all([api('settings'), api('meta')]);
  SET = s; STATES = meta.states;
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#brandName').textContent = (SET.company_name || 'MAA KRUPA').split(' ').slice(0, 2).join(' ');
  $('#whoami').textContent = `${ME.name || ME.username} (${ME.role})`;
  $('#todayLbl').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  $('#warn').innerHTML = info.default_password ? `<div class="banner">Security notice: you are still using the default password. <a href="#/settings?tab=password">Change it now</a>.</div>` : '';
  buildNav();
  router();
}
async function boot() {
  $('#loginForm').onsubmit = async e => {
    e.preventDefault(); $('#loginErr').textContent = '';
    try { const r = await post('login', { username: e.target.username.value, password: e.target.password.value }); await startApp(r); }
    catch (err) { $('#loginErr').textContent = err.message; }
  };
  try { const r = await api('me'); await startApp(r); } catch (e) { showLogin(); }
}
