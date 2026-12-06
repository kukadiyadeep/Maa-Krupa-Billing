/* ================= DASHBOARD ================= */
function fyList() {
  const sm = parseInt(SET.fy_start_month) || 4, t = new Date();
  let sy = (t.getMonth() + 1) >= sm ? t.getFullYear() : t.getFullYear() - 1;
  const out = [];
  for (let k = 0; k < 4; k++) { const y = sy - k; out.push([`${String(y).slice(2)}-${String(y + 1).slice(2)}`, `FY ${y}-${String(y + 1).slice(2)}`]); }
  return out;
}
const PAL = ['#0B1F4B', '#C9A227', '#3c6fd1', '#2a9d8f', '#e76f51', '#8d99ae', '#6a4c93', '#f4a261'];
function mkChart(id, cfg) { const c = new Chart($('#' + id), cfg); charts.push(c); return c; }
const monthLbl = m => { const [y, mo] = m.split('-'); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+mo - 1] + " '" + y.slice(2); };
route(/^\/$/, 'Dashboard', async (_, p) => {
  const fy = p.fy || 'all';
  const d = await api('dashboard' + qs({ fy }));
  const card = (k, v, s = '', cls = '') => `<div class="card gold ${cls}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  $('#view').innerHTML = `
  <div class="bar"><label>Period:&nbsp;<select id="fySel"><option value="all">All time</option>${fyList().map(([v, l]) => `<option value="${v}" ${v === fy ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <span class="hint">Receivable / payable figures are always current. Sales, purchase, GST and received follow the period.</span><span class="sp"></span>
    ${can('staff') ? '<a class="btn primary" href="#/invoices/new">+ New Invoice</a><a class="btn" href="#/receipts?new=1">+ Receive Payment</a><a class="btn" href="#/challans/new">+ Mill Challan</a>' : ''}</div>
  <div class="cards">
    ${card('Total Sales (incl. GST)', rs(d.total_sales), d.invoice_count + ' invoices')}
    ${card('Total Purchase', rs(d.total_purchase))}
    ${card('Receivables (Outstanding)', rs(d.receivables), 'from customers', 'bad')}
    ${card('Payables (Outstanding)', rs(d.payables), 'to suppliers')}
    ${card("Today's Sales", rs(d.today_sales))}
    ${card('Monthly Sales', rs(d.month_sales), 'this month')}
    ${card('Pending Payments', d.pending_invoices + ' invoices', 'Overdue: ' + rs(d.overdue_amount), d.overdue_amount > 0 ? 'bad' : '')}
    ${card('Payments Received', rs(d.total_received), '', 'ok')}
    ${card('GST Collected', rs(d.gst_collected))}
    ${card('Total Customers', d.customers)}
    ${card('Total Suppliers', d.suppliers)}
    ${card('Mill Challans', d.challans)}
  </div>
  <div class="grid2">
    <div class="panel"><h3>Monthly Sales (last 12 months)</h3><div class="chartbox"><canvas id="c1"></canvas></div></div>
    <div class="panel"><h3>Monthly Purchases</h3><div class="chartbox"><canvas id="c2"></canvas></div></div>
    <div class="panel"><h3>Outstanding Payments - Top Customers</h3><div class="chartbox"><canvas id="c3"></canvas></div></div>
    <div class="panel"><h3>Customer-wise Sales</h3><div class="chartbox"><canvas id="c4"></canvas></div></div>
  </div>
  <div class="panel"><h3>Payment Collection Trend</h3><div class="chartbox"><canvas id="c5"></canvas></div></div>
  <div class="grid2">
    <div class="panel"><h3>Recent Invoices</h3>${table([
      { h: 'Invoice', f: r => `<a class="nm" href="#/invoices/${r.id}">${esc(r.number)}</a>` }, { h: 'Party', f: r => esc(r.party_name) },
      { h: 'Amount', cls: 'num', f: r => fmt(r.total) }, { h: 'Status', f: r => chip(r.pay_status) }], d.recent_invoices)}</div>
    <div class="panel"><h3>Recent Customer Payments</h3>${table([
      { h: 'Receipt', f: r => `<a class="nm" href="#/receipts?view=${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Customer', f: r => esc(r.customer) },
      { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }], d.recent_receipts, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' })}</div>
  </div>`;
  $('#fySel').onchange = e => go('#/?fy=' + e.target.value);
  const L = d.charts.months.map(monthLbl);
  const grid = { color: '#edf0f6' };
  const moneyTick = v => v >= 1e7 ? (v / 1e7) + 'Cr' : v >= 1e5 ? (v / 1e5) + 'L' : v >= 1e3 ? (v / 1e3) + 'k' : v;
  const base = { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + rs(c.parsed.y ?? c.parsed.x ?? c.parsed) } } }, scales: { y: { grid, ticks: { callback: moneyTick } }, x: { grid: { display: false } } } };
  mkChart('c1', { type: 'bar', data: { labels: L, datasets: [{ data: d.charts.sales, backgroundColor: '#0B1F4B', borderRadius: 4 }] }, options: base });
  mkChart('c2', { type: 'bar', data: { labels: L, datasets: [{ data: d.charts.purchases, backgroundColor: '#C9A227', borderRadius: 4 }] }, options: base });
  mkChart('c5', { type: 'line', data: { labels: L, datasets: [{ data: d.charts.collections, borderColor: '#1e8e4e', backgroundColor: 'rgba(30,142,78,.12)', fill: true, tension: .3 }] }, options: base });
  if (d.charts.outstanding.length) mkChart('c3', { type: 'bar', data: { labels: d.charts.outstanding.map(x => x.name), datasets: [{ data: d.charts.outstanding.map(x => x.value), backgroundColor: '#c62828', borderRadius: 4 }] },
    options: { ...base, indexAxis: 'y', scales: { x: { grid, ticks: { callback: moneyTick } }, y: { grid: { display: false } } }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + rs(c.parsed.x) } } } } });
  else $('#c3').parentElement.innerHTML = '<div class="empty">No outstanding payments</div>';
  if (d.charts.customer_sales.length) mkChart('c4', { type: 'doughnut', data: { labels: d.charts.customer_sales.map(x => x.name), datasets: [{ data: d.charts.customer_sales.map(x => x.value), backgroundColor: PAL }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: c => ' ' + c.label + ': ' + rs(c.parsed) } } } } });
  else $('#c4').parentElement.innerHTML = '<div class="empty">No sales yet</div>';
}, true);

/* ================= CUSTOMERS ================= */
route(/^\/customers$/, 'Customers', async (_, p) => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search name, mobile, GSTIN, city..." value="${esc(p.q || '')}">
    <label><input type="checkbox" id="inact" style="width:auto"> show inactive</label><span class="sp"></span>
    <a class="btn" href="/api/customers/export?format=xlsx">Export Excel</a><a class="btn" href="/api/customers/export?format=pdf&download=1">Export PDF</a>
    ${can('staff') ? '<button class="btn primary" data-act="cust-new">+ Add Customer</button>' : ''}</div><div id="list"></div>`;
  const load = async () => {
    const rows = await api('customers' + qs({ q: $('#q').value, all: $('#inact').checked ? 1 : '' }));
    $('#list').innerHTML = table([
      { h: 'Customer', f: r => `<a class="nm" href="#/customers/${r.id}">${esc(r.name)}</a>${r.active ? '' : ' <span class="chip Cancelled">inactive</span>'}<div class="hint">${esc(r.city || '')}</div>` },
      { h: 'Mobile', f: r => esc(r.mobile) }, { h: 'GSTIN', f: r => esc(r.gstin) },
      { h: 'Total Invoiced', cls: 'num', f: r => fmt(r.invoiced) }, { h: 'Received', cls: 'num', f: r => fmt(r.received) },
      { h: 'Outstanding', cls: 'num', f: r => `<b>${fmt(r.outstanding)}</b>` }, { h: 'Status', f: r => chip(r.pay_status) },
      { h: '', cls: 'act', f: r => `<a class="btn sm" href="#/customers/${r.id}">Ledger</a> ${can('staff') ? `<button class="btn sm" data-act="cust-edit" data-id="${r.id}">Edit</button>` : ''} ${can('admin') ? `<button class="btn sm danger" data-act="cust-del" data-id="${r.id}">Delete</button>` : ''}` }], rows);
  };
  window.reloadList = load; load();
  $('#q').oninput = debounce(load); $('#inact').onchange = load;
  if (p.new) ACTIONS['cust-new']({});
});
function customerForm(c = {}, after) {
  const isNew = !c.id;
  const m = modal({ title: isNew ? 'Add Customer' : 'Edit Customer', size: 'wide', body: `<form id="cf"><div class="fgrid">
    ${inp('Customer / Company Name', 'name', c.name, { req: 1, cls: 'span2' })}${inp('Contact Person', 'contact_person', c.contact_person)}${sel('Customer Type', 'customer_type', ['Regular', 'Wholesaler', 'Retailer', 'Exporter', 'Mill', 'Other'], c.customer_type || 'Regular')}
    ${inp('Mobile Number', 'mobile', c.mobile, { a: { inputmode: 'tel' } })}${inp('WhatsApp Number', 'whatsapp', c.whatsapp, { a: { inputmode: 'tel' } })}${inp('Email Address', 'email', c.email, { type: 'email', cls: 'span2' })}
    ${inp('GSTIN', 'gstin', c.gstin, { cls: 'span2', a: { maxlength: 15, style: 'text-transform:uppercase' } })}${inp('PAN Number', 'pan', c.pan, { a: { maxlength: 10, style: 'text-transform:uppercase' } })}${inp('Broker / Agent Name', 'broker', c.broker)}
    <div class="span4 hint" id="gstHint">Enter GSTIN to validate it and auto-fill state and PAN. (Company name auto-fetch from the GST portal needs an official GST API subscription, so it is not built in.)</div>
    ${area('Billing Address', 'billing_address', c.billing_address, { cls: 'span2' })}${area('Shipping Address (blank = same as billing)', 'shipping_address', c.shipping_address && c.shipping_address !== c.billing_address ? c.shipping_address : '', { cls: 'span2' })}
    ${inp('City', 'city', c.city)}${sel('State', 'state_code', stateOpts(), c.state_code || SET.state_code)}${inp('PIN Code', 'pin', c.pin, { a: { maxlength: 6, inputmode: 'numeric' } })}${inp('Payment Terms (credit days)', 'credit_days', c.credit_days ?? SET.default_terms_days ?? 30, { type: 'number', a: { min: 0 } })}
    ${inp('Opening Balance (₹, receivable +)', 'opening_balance', c.opening_balance || 0, { type: 'number', a: { step: '0.01' } })}${inp('Credit Limit (₹, 0 = no limit)', 'credit_limit', c.credit_limit || 0, { type: 'number', a: { step: '0.01', min: 0 } })}
    ${area('Notes', 'notes', c.notes, { cls: 'span2' })}</div>
    <div class="formfoot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" type="submit">Save Customer</button></div></form>` });
  const f = $('#cf', m.el);
  $('[data-x]', f).onclick = m.close;
  f.gstin.onblur = async () => {
    const g = f.gstin.value.trim().toUpperCase(); f.gstin.value = g; const h = $('#gstHint', m.el);
    if (!g) return;
    const r = await api('gstin/' + g);
    if (r.valid) { f.state_code.value = r.state_code; if (!f.pan.value) f.pan.value = r.pan; h.className = 'span4 hint ok'; h.textContent = `GSTIN is valid. State: ${r.state} (${r.state_code}), PAN: ${r.pan}`; }
    else { h.className = 'span4 hint bad'; h.textContent = r.error; }
  };
  f.onsubmit = async e => {
    e.preventDefault(); const o = formObj(f); o.state = STATES[o.state_code] || '';
    await guard(async () => { await (isNew ? post('customers', o) : put('customers/' + c.id, o)); m.close(); toast('Customer saved', 'ok'); after && after(); });
  };
}
const refresh = () => { if (/[?&]new=1/.test(location.hash)) location.hash = location.hash.replace(/[?&]new=1&?/, '').replace(/\?$/, ''); else router(); };
act('cust-new', () => customerForm({}, refresh));
act('cust-edit', async d => customerForm(await api('customers/' + d.id), refresh));
act('cust-del', async d => {
  if (!await confirmBox('Delete this customer? If it has any invoices/payments it will only be made inactive (records are never destroyed).')) return;
  const r = await del('customers/' + d.id); toast(r.deactivated ? 'Customer has transactions - marked inactive' : 'Customer deleted', 'ok'); router();
});

/* ---- ledger view (used on customer page and statements page) ---- */
async function ledgerView(el, id, defRange = 'all') {
  el.innerHTML = `<div class="bar">${rangeBar('lg', defRange)}<span class="sp"></span>
    <button class="btn" id="lgPdf">PDF</button><button class="btn" id="lgXls">Excel</button><button class="btn gold" id="lgWa">Share on WhatsApp</button></div><div id="lgBody"></div>`;
  let data;
  const prm = () => qs(rangeParams('lg'));
  const load = async () => {
    data = await api(`customers/${id}/ledger` + prm());
    const rows = [];
    rows.push(`<tr><td></td><td><b>Opening Balance</b></td><td></td><td class="num"></td><td class="num"></td><td class="num"><b>${fmt(data.opening)}</b></td></tr>`);
    data.rows.forEach(r => rows.push(`<tr class="${r.cancelled ? 'dim' : ''}"><td>${dmy(r.date)}</td><td>${esc(r.desc)}</td><td>${esc(r.ref)}</td><td class="num">${r.debit ? fmt(r.debit) : ''}</td><td class="num">${r.credit ? fmt(r.credit) : ''}</td><td class="num">${fmt(r.balance)}</td></tr>`));
    rows.push(`<tr class="tot"><td></td><td>CLOSING OUTSTANDING</td><td></td><td class="num">${fmt(data.total_debit)}</td><td class="num">${fmt(data.total_credit)}</td><td class="num">${fmt(data.closing)}</td></tr>`);
    $('#lgBody').innerHTML = `<div class="tw"><table><thead><tr><th>Date</th><th>Description</th><th>Invoice / Doc No.</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <div class="hint" style="margin-top:6px">Debit = amount customer owes (invoices, debit notes, opening). Credit = payments, credit notes. Cancelled invoices are shown struck-through and excluded.</div>`;
  };
  bindRange('lg', load);
  const url = f => `/api/customers/${id}/statement${qs({ ...rangeParams('lg'), format: f, download: 1 })}`;
  $('#lgPdf').onclick = () => pdfModal(`/api/customers/${id}/statement${qs({ ...rangeParams('lg'), format: 'pdf' })}`, 'Customer Statement');
  $('#lgXls').onclick = () => { location.href = url('xlsx'); };
  $('#lgWa').onclick = async () => {
    const c = await api('customers/' + id);
    const msg = `Dear ${c.name},\nStatement of account from ${SET.company_name}\nClosing outstanding as on ${dmy(today())}: ${rs(data.closing)}\nTotal invoiced: ${rs(c.invoiced)}, Received: ${rs(c.received)}\nThe detailed statement PDF is attached. Thank you.`;
    const a = document.createElement('a'); a.href = url('pdf'); a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    toast('Statement PDF downloaded - attach it in the WhatsApp chat that opens', 'ok');
    setTimeout(() => openWhatsApp(c.whatsapp || c.mobile, msg), 600);
  };
  await load();
}

route(/^\/customers\/(\d+)$/, 'Customer Account', async ([id]) => {
  const c = await api('customers/' + id);
  const ob = c.opening_balance || 0;
  $('#view').innerHTML = `
  <div class="bar"><h2 style="margin-right:12px">${esc(c.name)}</h2>${chip(c.pay_status)}<span class="sp"></span>
    <a class="btn" href="#/customers">&larr; All customers</a>
    ${can('staff') ? `<button class="btn" data-act="cust-edit" data-id="${c.id}">Edit</button><a class="btn primary" href="#/invoices/new?customer=${c.id}">+ Invoice</a><a class="btn gold" href="#/receipts?new=1&customer=${c.id}">+ Receive Payment</a>` : ''}</div>
  <div class="panel"><div class="kv"><div>Contact</div><div>${esc(c.contact_person || '')} ${esc(c.mobile || '')} ${esc(c.email || '')}</div><div>GSTIN / PAN</div><div>${esc(c.gstin || '-')} / ${esc(c.pan || '-')}</div>
    <div>Address</div><div>${esc(c.billing_address || '')} ${esc(c.city || '')} ${esc(c.state || '')} ${esc(c.pin || '')}</div><div>Broker / Terms</div><div>${esc(c.broker || '-')} / ${c.credit_days} days${c.credit_limit ? ' / limit ' + rs(c.credit_limit) : ''}</div></div></div>
  <div class="cards">
    <div class="card"><div class="k">Opening Balance</div><div class="v">${rs(ob)}</div></div>
    <div class="card"><div class="k">Total Sales (taxable)</div><div class="v">${rs(c.sales)}</div></div>
    <div class="card"><div class="k">Total Invoice Amount</div><div class="v">${rs(c.invoiced)}</div></div>
    <div class="card"><div class="k">Payments Received</div><div class="v">${rs(c.received)}</div></div>
    <div class="card"><div class="k">Debit Amount</div><div class="v">${rs(c.debit)}</div></div>
    <div class="card"><div class="k">Credit Amount</div><div class="v">${rs(c.credit)}</div></div>
    <div class="card gold ${c.outstanding > 0 ? 'bad' : 'ok'}"><div class="k">Outstanding Amount</div><div class="v">${rs(c.outstanding)}</div></div>
    <div class="card"><div class="k">Due Date / Overdue</div><div class="v" style="font-size:16px">${c.due_date ? dmy(c.due_date) : '-'}</div><div class="s">${c.overdue_days ? c.overdue_days + ' days overdue' : 'Not overdue'}</div></div>
  </div>
  <div class="calc"><b>How outstanding is calculated:</b> Opening ${rs(ob)} + Invoices ${rs(c.invoiced)} + Debit notes ${rs(c.debit_notes)} &minus; Payments ${rs(c.received)} &minus; Credit notes ${rs(c.credit_notes)} = <b>${rs(c.outstanding)}</b> (cancelled invoices are excluded).</div>
  <div class="tabs" id="tabs">${['Ledger', 'Invoices', 'Receipts', 'Notes', 'Challans'].map((t, i) => `<button data-t="${t}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div><div id="tabBody"></div>`;
  const tabs = {
    Ledger: el => ledgerView(el, c.id),
    Invoices: el => el.innerHTML = table([{ h: 'Invoice', f: r => `<a class="nm" href="#/invoices/${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Due', f: r => dmy(r.due_date) },
      { h: 'Amount', cls: 'num', f: r => fmt(r.total) }, { h: 'Paid', cls: 'num', f: r => fmt(r.paid + r.credited) }, { h: 'Balance', cls: 'num', f: r => fmt(r.balance) }, { h: 'Overdue', cls: 'num', f: r => r.overdue_days || '' }, { h: 'Status', f: r => chip(r.pay_status) }], c.invoices, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' }),
    Receipts: el => el.innerHTML = table([{ h: 'Receipt', f: r => `<a class="nm" href="#/receipts?view=${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Mode', f: r => esc(r.mode) }, { h: 'Reference', f: r => esc(r.txn_id || r.cheque_no || '') }, { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }, { h: 'Status', f: r => chip(r.status) }], c.receipts, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' }),
    Notes: el => el.innerHTML = table([{ h: 'Note', f: r => esc(r.number) }, { h: 'Type', f: r => r.type === 'credit' ? 'Credit Note' : 'Debit Note' }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }, { h: 'Reason', f: r => esc(r.reason) }, { h: 'Status', f: r => chip(r.status) }], c.notes),
    Challans: el => el.innerHTML = table([{ h: 'Challan', f: r => `<a class="nm" href="#/challans/${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Item', f: r => esc(r.item_name) }, { h: 'Lot', f: r => esc(r.lot_no) }, { h: 'Taka', cls: 'num', f: r => r.total_taka }, { h: 'Meters', cls: 'num', f: r => fmt(r.total_meters) }, { h: 'Status', f: r => chip(r.status) }], c.challans)
  };
  const show = async t => { $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); await tabs[t]($('#tabBody')); };
  $$('#tabs button').forEach(b => b.onclick = () => show(b.dataset.t));
  show('Ledger');
});

/* ================= STATEMENTS ================= */
route(/^\/statements$/, 'Customer Statement / Ledger', async (_, p) => {
  const custs = await api('customers');
  $('#view').innerHTML = `<div class="bar"><label>Customer:&nbsp;<select id="cs" style="min-width:260px"><option value="">-- Select customer --</option>${custs.map(c => `<option value="${c.id}" ${String(c.id) === p.customer ? 'selected' : ''}>${esc(c.name)} (${fmt(c.outstanding)})</option>`).join('')}</select></label></div><div id="sb"><div class="empty">Select a customer to see the statement.</div></div>`;
  const loadS = () => { const v = $('#cs').value; if (v) ledgerView($('#sb'), v, 'this_year'); };
  $('#cs').onchange = loadS; loadS();
});

/* ================= OUTSTANDING ================= */
route(/^\/outstanding$/, 'Customer Outstanding', async () => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search customer..."><select id="st"><option value="">All statuses</option><option>Overdue</option><option>Unpaid</option><option>Partially Paid</option><option>Paid</option></select><span class="sp"></span>
    <a class="btn" href="/api/reports/outstanding?format=xlsx">Excel</a><a class="btn" href="/api/reports/outstanding?format=pdf&download=1">PDF</a><a class="btn" href="/api/reports/outstanding?format=csv">CSV</a></div><div id="list"></div>`;
  const load = async () => {
    const rows = await api('outstanding' + qs({ q: $('#q').value, status: $('#st').value }));
    const t = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
    $('#list').innerHTML = table([
      { h: 'Customer', f: r => `<a class="nm" href="#/customers/${r.id}">${esc(r.name)}</a><div class="hint">${esc(r.mobile || '')}</div>` }, { h: 'Opening', cls: 'num', f: r => fmt(r.opening_balance) },
      { h: 'Total Sales', cls: 'num', f: r => fmt(r.sales) }, { h: 'Invoice Amt', cls: 'num', f: r => fmt(r.invoiced) }, { h: 'Payments', cls: 'num', f: r => fmt(r.received) },
      { h: 'Debit', cls: 'num', f: r => fmt(r.debit) }, { h: 'Credit', cls: 'num', f: r => fmt(r.credit) }, { h: 'Outstanding', cls: 'num', f: r => `<b>${fmt(r.outstanding)}</b>` },
      { h: 'Due Date', f: r => dmy(r.due_date) }, { h: 'Overdue Days', cls: 'num', f: r => r.overdue_days || '' }, { h: 'Status', f: r => chip(r.pay_status) },
      { h: '', cls: 'act', f: r => can('staff') && r.outstanding > 0 ? `<a class="btn sm gold" href="#/receipts?new=1&customer=${r.id}">Receive</a>` : '' }], rows,
      { foot: `<tr class="tot"><td>TOTAL</td><td class="num">${fmt(t('opening_balance'))}</td><td class="num">${fmt(t('sales'))}</td><td class="num">${fmt(t('invoiced'))}</td><td class="num">${fmt(t('received'))}</td><td class="num">${fmt(t('debit'))}</td><td class="num">${fmt(t('credit'))}</td><td class="num">${fmt(t('outstanding'))}</td><td colspan="4"></td></tr>` });
  };
  load(); $('#q').oninput = debounce(load); $('#st').onchange = load;
});
