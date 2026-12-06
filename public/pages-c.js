/* ================= PRODUCTS & STOCK ================= */
route(/^\/products$/, 'Products & Stock', async () => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search product, code, HSN..."><span class="sp"></span>${can('staff') ? '<button class="btn primary" data-act="pr-new">+ Add Product</button>' : ''}</div><div id="list"></div>
  <div class="hint" style="margin-top:8px">Stock = Opening + Purchases (stock in) - Sales (stock out) +/- Adjustments. Only lines picked from the product list on invoices/bills move stock. For taka-wise meter tracking see Mill Challans and the Taka &amp; Meter report.</div>`;
  const load = async () => {
    const rows = await api('products' + qs({ q: $('#q').value }));
    $('#list').innerHTML = table([{ h: 'Product', f: r => `<b>${esc(r.name)}</b><div class="hint">${esc(r.code || '')} ${esc(r.description || '')}</div>` }, { h: 'HSN', f: r => esc(r.hsn) }, { h: 'Unit', f: r => esc(r.unit) },
      { h: 'Purchase Rate', cls: 'num', f: r => fmt(r.purchase_rate) }, { h: 'Selling Rate', cls: 'num', f: r => fmt(r.selling_rate) }, { h: 'GST %', cls: 'num', f: r => r.gst_rate },
      { h: 'Stock In', cls: 'num', f: r => r.track_stock ? qty(r.stock_in) : '-' }, { h: 'Stock Out', cls: 'num', f: r => r.track_stock ? qty(r.stock_out) : '-' }, { h: 'Available', cls: 'num', f: r => r.track_stock ? `<b style="color:${r.available < 0 ? 'var(--bad)' : 'inherit'}">${qty(r.available)}</b>` : '-' },
      { h: 'Sales Value', cls: 'num', f: r => fmt(r.sales_value) }, { h: 'Purchase Value', cls: 'num', f: r => fmt(r.purchase_value) },
      { h: '', cls: 'act', f: r => can('staff') ? `<button class="btn sm" data-act="pr-adj" data-id="${r.id}">Adjust</button> <button class="btn sm" data-act="pr-edit" data-id="${r.id}">Edit</button> ${can('admin') ? `<button class="btn sm danger" data-act="pr-del" data-id="${r.id}">Del</button>` : ''}` : '' }], rows);
  };
  load(); $('#q').oninput = debounce(load);
});
function productForm(p = {}) {
  const m = modal({ title: p.id ? 'Edit Product' : 'Add Product', body: `<form id="pf"><div class="fgrid c2">${inp('Product Name', 'name', p.name, { req: 1, cls: 'span2' })}${inp('Product Code', 'code', p.code)}${inp('HSN Code', 'hsn', p.hsn, { a: { maxlength: 8 } })}
    ${sel('Unit', 'unit', units(), p.unit || units()[0])}${sel('GST Rate %', 'gst_rate', [...new Set([...gstRates(), String(p.gst_rate ?? SET.default_gst)])], p.gst_rate ?? SET.default_gst)}${inp('Purchase Rate', 'purchase_rate', p.purchase_rate || 0, { type: 'number', a: { step: '0.01' } })}${inp('Selling Rate', 'selling_rate', p.selling_rate || 0, { type: 'number', a: { step: '0.01' } })}
    ${inp('Opening Stock', 'opening_stock', p.opening_stock || 0, { type: 'number', a: { step: 'any' } })}<label class="f"><span>Track stock</span><label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" name="track_stock" style="width:auto" ${p.track_stock !== 0 ? 'checked' : ''}> Yes</label></label>
    ${area('Description', 'description', p.description, { cls: 'span2' })}</div><div class="formfoot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>` });
  const f = $('#pf', m.el); $('[data-x]', f).onclick = m.close;
  f.onsubmit = async e => { e.preventDefault(); await guard(async () => { const o = formObj(f); await (p.id ? put('products/' + p.id, o) : post('products', o)); m.close(); toast('Product saved', 'ok'); router(); }); };
}
act('pr-new', () => productForm()); act('pr-edit', async d => productForm((await api('products?all=1')).find(x => x.id == d.id)));
act('pr-del', async d => { if (await confirmBox('Delete product? If used in invoices/bills it is only made inactive.')) { const r = await del('products/' + d.id); toast(r.deactivated ? 'Product made inactive (it has history)' : 'Deleted', 'ok'); router(); } });
act('pr-adj', d => { const m = modal({ title: 'Stock Adjustment', body: `<form id="af"><div class="fgrid c2">${inp('Date', 'date', today(), { type: 'date' })}${inp('Quantity (+ add / - reduce)', 'qty', '', { type: 'number', req: 1, a: { step: 'any' } })}${inp('Reason', 'reason', '', { cls: 'span2' })}</div><div class="formfoot"><button class="btn primary">Save</button></div></form>` });
  $('#af', m.el).onsubmit = async e => { e.preventDefault(); await guard(async () => { await post(`products/${d.id}/adjust`, formObj(e.target)); m.close(); toast('Stock adjusted', 'ok'); router(); }); }; });

/* ================= SUPPLIERS ================= */
route(/^\/suppliers$/, 'Suppliers', async () => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search supplier..."><span class="sp"></span>${can('staff') ? '<button class="btn primary" data-act="su-new">+ Add Supplier</button>' : ''}</div><div id="list"></div>`;
  const load = async () => { const rows = await api('suppliers' + qs({ q: $('#q').value }));
    $('#list').innerHTML = table([{ h: 'Supplier', f: r => `<a class="nm" href="#/suppliers/${r.id}">${esc(r.name)}</a>` }, { h: 'Mobile', f: r => esc(r.mobile) }, { h: 'GSTIN', f: r => esc(r.gstin) }, { h: 'Billed', cls: 'num', f: r => fmt(r.billed) }, { h: 'Paid', cls: 'num', f: r => fmt(r.paid) }, { h: 'Outstanding', cls: 'num', f: r => `<b>${fmt(r.outstanding)}</b>` },
      { h: '', cls: 'act', f: r => `<a class="btn sm" href="#/suppliers/${r.id}">Ledger</a> ${can('staff') ? `<button class="btn sm" data-act="su-edit" data-id="${r.id}">Edit</button>` : ''} ${can('admin') ? `<button class="btn sm danger" data-act="su-del" data-id="${r.id}">Del</button>` : ''}` }], rows); };
  load(); $('#q').oninput = debounce(load);
});
function supplierForm(s = {}) {
  const m = modal({ title: s.id ? 'Edit Supplier' : 'Add Supplier', size: 'wide', body: `<form id="sf"><div class="fgrid">${inp('Supplier Name', 'name', s.name, { req: 1, cls: 'span2' })}${inp('Contact Person', 'contact_person', s.contact_person)}${inp('Mobile', 'mobile', s.mobile)}
    ${inp('Email', 'email', s.email, { type: 'email', cls: 'span2' })}${inp('GSTIN', 'gstin', s.gstin, { a: { maxlength: 15, style: 'text-transform:uppercase' } })}${inp('PAN', 'pan', s.pan, { a: { maxlength: 10 } })}${area('Address', 'billing_address', s.address, { cls: 'span2' })}${inp('City', 'city', s.city)}${sel('State', 'state_code', stateOpts(), s.state_code || SET.state_code)}
    ${inp('PIN', 'pin', s.pin)}${inp('Opening Balance (₹ we owe +)', 'opening_balance', s.opening_balance || 0, { type: 'number', a: { step: '0.01' } })}${area('Notes', 'notes', s.notes, { cls: 'span2' })}</div>
    <div class="formfoot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>` });
  const f = $('#sf', m.el); $('[data-x]', f).onclick = m.close;
  f.onsubmit = async e => { e.preventDefault(); const o = formObj(f); o.address = o.billing_address; o.state = STATES[o.state_code] || ''; await guard(async () => { await (s.id ? put('suppliers/' + s.id, o) : post('suppliers', o)); m.close(); toast('Supplier saved', 'ok'); router(); }); };
}
act('su-new', () => supplierForm()); act('su-edit', async d => supplierForm(await api('suppliers/' + d.id)));
act('su-del', async d => { if (await confirmBox('Delete supplier? If it has bills it is only made inactive.')) { const r = await del('suppliers/' + d.id); toast(r.deactivated ? 'Supplier made inactive' : 'Deleted', 'ok'); router(); } });
route(/^\/suppliers\/(\d+)$/, 'Supplier Ledger', async ([id]) => {
  const s = await api('suppliers/' + id); const L = await api(`suppliers/${id}/ledger`);
  $('#view').innerHTML = `<div class="bar"><h2>${esc(s.name)}</h2><span class="sp"></span><a class="btn" href="#/suppliers">&larr; Suppliers</a><a class="btn" href="/api/suppliers/${id}/statement?format=pdf&download=1">PDF</a><a class="btn" href="/api/suppliers/${id}/statement?format=xlsx">Excel</a>
    ${can('staff') ? `<button class="btn primary" data-act="pu-new" data-sup="${id}">+ Purchase Bill</button><button class="btn gold" data-act="pp-new" data-sup="${id}">+ Payment Made</button>` : ''}</div>
  <div class="cards"><div class="card"><div class="k">Opening</div><div class="v">${rs(s.opening_balance)}</div></div><div class="card"><div class="k">Total Billed</div><div class="v">${rs(s.billed)}</div></div><div class="card"><div class="k">Paid</div><div class="v">${rs(s.paid)}</div></div><div class="card gold bad"><div class="k">Outstanding (we owe)</div><div class="v">${rs(s.outstanding)}</div></div></div>
  <div class="tw"><table><thead><tr><th>Date</th><th>Description</th><th>Bill / Ref</th><th class="num">Payment (Debit)</th><th class="num">Bill (Credit)</th><th class="num">Balance</th></tr></thead><tbody>
  <tr><td></td><td><b>Opening Balance</b></td><td></td><td></td><td></td><td class="num"><b>${fmt(L.opening)}</b></td></tr>${L.rows.map(r => `<tr><td>${dmy(r.date)}</td><td>${esc(r.desc)}</td><td>${esc(r.ref)}</td><td class="num">${r.debit ? fmt(r.debit) : ''}</td><td class="num">${r.credit ? fmt(r.credit) : ''}</td><td class="num">${fmt(r.balance)}</td></tr>`).join('')}
  <tr class="tot"><td></td><td>CLOSING OUTSTANDING</td><td></td><td class="num">${fmt(L.total_debit)}</td><td class="num">${fmt(L.total_credit)}</td><td class="num">${fmt(L.closing)}</td></tr></tbody></table></div>`;
});

/* ================= PURCHASES ================= */
route(/^\/purchases$/, 'Purchase Bills & Payments', async () => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search bill or supplier..."><span class="sp"></span><a class="btn" href="/api/reports/purchase?format=xlsx">Excel</a>${can('staff') ? '<button class="btn primary" data-act="pu-new">+ Purchase Bill</button><button class="btn gold" data-act="pp-new">+ Payment Made</button>' : ''}</div><div id="list"></div><h3 style="margin:18px 0 8px">Payments made to suppliers</h3><div id="pays"></div>`;
  const load = async () => {
    const rows = await api('purchases' + qs({ q: $('#q').value }));
    $('#list').innerHTML = table([{ h: 'Bill No.', f: r => esc(r.bill_no) }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Supplier', f: r => `<a href="#/suppliers/${r.supplier_id}">${esc(r.supplier_name)}</a>` }, { h: 'Taxable', cls: 'num', f: r => fmt(r.taxable) }, { h: 'GST', cls: 'num', f: r => fmt(r.cgst + r.sgst + r.igst) }, { h: 'Total', cls: 'num', f: r => `<b>${fmt(r.total)}</b>` }, { h: 'Status', f: r => chip(r.status) },
      { h: '', cls: 'act', f: r => can('admin') && r.status === 'active' ? `<button class="btn sm danger" data-act="pu-cancel" data-id="${r.id}">Cancel</button>` : '' }], rows, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' });
    const pays = await api('purchase-payments');
    $('#pays').innerHTML = table([{ h: 'Date', f: r => dmy(r.date) }, { h: 'Supplier', f: r => esc(r.supplier_name) }, { h: 'Bill', f: r => esc(r.bill_no || '') }, { h: 'Mode', f: r => esc(r.mode) }, { h: 'Reference', f: r => esc(r.reference) }, { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }, { h: 'Status', f: r => chip(r.status) },
      { h: '', cls: 'act', f: r => can('admin') && r.status === 'active' ? `<button class="btn sm danger" data-act="pp-cancel" data-id="${r.id}">Cancel</button>` : '' }], pays, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' });
  };
  load(); $('#q').oninput = debounce(load);
});
act('pu-cancel', async d => { const r = await askReason('Cancel purchase bill'); if (r) { await post(`purchases/${d.id}/cancel`, { reason: r }); toast('Cancelled', 'ok'); router(); } });
act('pp-cancel', async d => { const r = await askReason('Cancel payment'); if (r) { await post(`purchase-payments/${d.id}/cancel`, { reason: r }); toast('Cancelled', 'ok'); router(); } });
act('pp-new', async d => {
  const sups = await api('suppliers');
  const m = modal({ title: 'Payment Made to Supplier', body: `<form id="ppf"><div class="fgrid c2">${sel('Supplier', 'supplier_id', [['', '-- Select --'], ...sups.map(s => [s.id, `${s.name} (owe ${fmt(s.outstanding)})`])], d.sup || '', { req: 1, cls: 'span2' })}${inp('Date', 'date', today(), { type: 'date' })}${inp('Amount (₹)', 'amount', '', { type: 'number', req: 1, a: { step: '0.01' } })}
    ${sel('Mode', 'mode', ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'], 'Bank Transfer')}${inp('Reference / UTR / Cheque', 'reference')}${area('Remarks', 'remarks', '', { cls: 'span2' })}</div><div class="formfoot"><button class="btn primary">Save Payment</button></div></form>` });
  $('#ppf', m.el).onsubmit = async e => { e.preventDefault(); await guard(async () => { await post('purchase-payments', formObj(e.target)); m.close(); toast('Payment saved', 'ok'); router(); }); };
});
act('pu-new', async d => {
  const [sups, prods] = await Promise.all([api('suppliers'), api('products')]);
  const m = modal({ title: 'New Purchase Bill', size: 'xl', body: `<form id="puf"><div class="fgrid">${sel('Supplier', 'supplier_id', [['', '-- Select --'], ...sups.map(s => [s.id, s.name])], d.sup || '', { req: 1, cls: 'span2' })}${inp("Supplier's Bill No.", 'bill_no', '', { req: 1 })}${inp('Bill Date', 'date', today(), { type: 'date', req: 1 })}${inp('Due Date', 'due_date', '', { type: 'date' })}${area('Notes', 'notes', '', { cls: 'span3', a: { rows: 1 } })}</div>
    <datalist id="pl">${prods.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>
    <div class="tw items" style="margin-top:12px"><table><thead><tr><th>Description</th><th>HSN</th><th>Qty</th><th>Unit</th><th>Rate</th><th>GST %</th><th>Total</th><th></th></tr></thead><tbody id="pib"></tbody></table></div>
    <div class="bar" style="margin-top:8px"><button type="button" class="btn" id="pia">+ Add line</button><span class="sp"></span><b id="pit"></b></div><div class="formfoot"><button class="btn primary">Save Bill</button></div></form>` });
  const f = $('#puf', m.el), tb = $('#pib', m.el);
  const calc = () => { let t = 0; [...tb.children].forEach(tr => { const tv = num($('.q', tr).value) * num($('.r', tr).value); const tot = tv + tv * num($('.g', tr).value) / 100; $('.t', tr).textContent = fmt(tot); t += tot; }); $('#pit', m.el).textContent = 'Approx. total: ' + rs(Math.round(t)); };
  const add = () => { const tr = document.createElement('tr'); tr.innerHTML = `<td><input class="d" list="pl" required></td><td><input class="h" style="width:80px"></td><td><input class="q" type="number" step="any" style="width:90px"></td><td><select class="u">${units().map(u => `<option>${esc(u)}</option>`).join('')}</select></td><td><input class="r" type="number" step="any" style="width:90px"></td><td><select class="g">${gstRates().map(g => `<option ${g == SET.default_gst ? 'selected' : ''}>${g}</option>`).join('')}</select></td><td class="ro num t"></td><td><button type="button" class="btn sm danger x">&times;</button></td>`;
    tb.appendChild(tr); $('.x', tr).onclick = () => { if (tb.children.length > 1) { tr.remove(); calc(); } };
    $('.d', tr).onchange = e => { const p = prods.find(x => x.name.toLowerCase() === e.target.value.toLowerCase()); if (p) { tr.dataset.pid = p.id; $('.h', tr).value = p.hsn || ''; $('.u', tr).value = p.unit; $('.r', tr).value = p.purchase_rate || ''; $('.g', tr).value = String(p.gst_rate).replace(/\.0$/, ''); calc(); } }; };
  add(); $('#pia', m.el).onclick = add; tb.addEventListener('input', calc);
  f.onsubmit = async e => { e.preventDefault(); const o = formObj(f); o.items = [...tb.children].map(tr => ({ product_id: tr.dataset.pid || null, description: $('.d', tr).value, hsn: $('.h', tr).value, qty: $('.q', tr).value, unit: $('.u', tr).value, rate: $('.r', tr).value, gst_pct: $('.g', tr).value }));
    await guard(async () => { await post('purchases', o); m.close(); toast('Purchase bill saved', 'ok'); router(); }); };
});

/* ================= REPORTS ================= */
route(/^\/reports$/, 'Reports & Analytics', async (_, p) => {
  const [list, custs, sups] = await Promise.all([api('reports'), api('customers?all=1'), api('suppliers?all=1')]);
  let cur = p.r || list[0].key;
  $('#view').innerHTML = `<div class="grid2" style="grid-template-columns:260px 1fr;align-items:start"><div class="panel" style="padding:8px"><div id="rl">${list.map(r => `<a href="#/reports?r=${r.key}" class="rl ${r.key === cur ? 'on' : ''}" style="display:block;padding:8px 10px;border-radius:6px;text-decoration:none;${r.key === cur ? 'background:var(--gold-soft);font-weight:700' : ''}">${esc(r.title)}</a>`).join('')}</div></div>
  <div><div class="bar" id="fb"></div><div id="rb"></div></div></div>`;
  const def = list.find(r => r.key === cur);
  $('#fb').innerHTML = `${def.noDates ? '' : rangeBar('rg', 'this_year')}
    ${def.needs.includes('customer_id') ? `<select id="rc" style="min-width:220px"><option value="">-- Select customer --</option>${custs.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : ''}
    ${def.needs.includes('supplier_id') ? `<select id="rs" style="min-width:220px"><option value="">-- Select supplier --</option>${sups.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : ''}
    <span class="sp"></span><button class="btn" data-fmt="pdf">PDF</button><button class="btn" data-fmt="xlsx">Excel</button><button class="btn" data-fmt="csv">CSV</button>`;
  const prm = () => ({ ...(def.noDates ? {} : rangeParams('rg')), customer_id: $('#rc') ? $('#rc').value : '', supplier_id: $('#rs') ? $('#rs').value : '' });
  const load = async () => {
    if ((def.needs.includes('customer_id') && !$('#rc').value) || (def.needs.includes('supplier_id') && !$('#rs').value)) { $('#rb').innerHTML = '<div class="empty">Select a party to view the report.</div>'; return; }
    try {
      const r = await api(`reports/${cur}` + qs(prm()));
      const cell = (c, v) => c.type === 'money' ? fmt(v) : c.type === 'date' ? dmy(v) : c.type === 'num' ? (v === null || v === undefined ? '' : qty(v)) : esc(v);
      $('#rb').innerHTML = `<div class="panel" style="padding:10px"><h3>${esc(r.title)}</h3><div class="hint">${esc(r.subtitle || '')}</div></div><div class="tw"><table><thead><tr>${r.columns.map(c => `<th class="${c.type === 'money' || c.type === 'num' ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
      ${r.rows.map(x => `<tr>${r.columns.map(c => `<td class="${c.type === 'money' || c.type === 'num' ? 'num' : ''}">${x[c.key] === null || x[c.key] === undefined ? '' : cell(c, x[c.key])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" class="empty">No records for this selection.</td></tr>`}
      ${r.totals ? `<tr class="tot">${r.columns.map(c => `<td class="${c.type === 'money' || c.type === 'num' ? 'num' : ''}">${r.totals[c.key] === undefined ? '' : cell(c, r.totals[c.key])}</td>`).join('')}</tr>` : ''}</tbody></table></div>${r.note ? `<div class="hint" style="margin-top:8px">${esc(r.note)}</div>` : ''}`;
    } catch (e) { $('#rb').innerHTML = `<div class="banner">${esc(e.message)}</div>`; }
  };
  if (!def.noDates) bindRange('rg', load);
  ['rc', 'rs'].forEach(i => { if ($('#' + i)) $('#' + i).onchange = load; });
  $$('[data-fmt]').forEach(b => b.onclick = () => {
    if ((def.needs.includes('customer_id') && !$('#rc').value) || (def.needs.includes('supplier_id') && !$('#rs').value)) return toast('Select a party first', 'bad');
    const f = b.dataset.fmt, u = `/api/reports/${cur}` + qs({ ...prm(), format: f, download: 1 });
    if (f === 'pdf') pdfModal(`/api/reports/${cur}` + qs({ ...prm(), format: 'pdf' }), 'Report'); else location.href = u; });
  load();
});

/* ================= SETTINGS ================= */
route(/^\/settings$/, 'Business Settings', async (_, p) => {
  if (ME.role !== 'admin') { $('#view').innerHTML = '<div class="banner">Only the admin can open settings.</div>'; return; }
  const S = await api('settings'); const tab = p.tab || 'company';
  const T = [['company', 'Company'], ['bank', 'Bank'], ['numbering', 'Numbering & GST'], ['design', 'Invoice / Challan Design'], ['images', 'Logo & Signature'], ['users', 'Users'], ['backup', 'Backup'], ['audit', 'Audit Log'], ['password', 'My Password']];
  $('#view').innerHTML = `<div class="tabs">${T.map(([k, l]) => `<a href="#/settings?tab=${k}" style="text-decoration:none"><button type="button" class="${k === tab ? 'on' : ''}">${l}</button></a>`).join('')}</div><div class="panel" id="sb"></div>`;
  const saveForm = (html, keys, extra) => { $('#sb').innerHTML = `<form id="sf">${html}<div class="formfoot"><button class="btn primary">Save Settings</button></div></form>`; const f = $('#sf');
    f.onsubmit = async e => { e.preventDefault(); const o = {}; keys.forEach(k => { if (f[k]) o[k] = f[k].type === 'checkbox' ? (f[k].checked ? '1' : '0') : f[k].value; }); await guard(async () => { SET = await put('settings', o); toast('Settings saved', 'ok'); $('#brandName').textContent = SET.company_name.split(' ').slice(0, 2).join(' '); }); }; extra && extra(f); };
  const I = (l, k, o = {}) => inp(l, k, S[k], o);
  if (tab === 'company') saveForm(`<h3>Company (default for all documents)</h3><div class="fgrid">${I('Company Name', 'company_name', { cls: 'span2' })}${I('GSTIN', 'gstin', { a: { maxlength: 15 } })}${I('PAN', 'pan')}${I('Tagline', 'tagline', { cls: 'span2' })}${sel('State', 'state_code', stateOpts(), S.state_code)}${I('City', 'city')}${area('Business Address', 'address', S.address, { cls: 'span2' })}${I('Phone', 'phone')}${I('Email', 'email')}</div>
    <h3 style="margin-top:18px">Different address / contact per document <span class="hint">(leave blank to use the default above)</span></h3><div class="fgrid c3">${['invoice', 'challan', 'receipt'].map(k => `<div class="f"><b style="text-transform:capitalize">${k} format</b>${area('Address', k + '_address', S[k + '_address'])}${inp('Phone', k + '_phone', S[k + '_phone'])}${inp('Email', k + '_email', S[k + '_email'])}</div>`).join('')}</div>`,
    ['company_name', 'gstin', 'pan', 'tagline', 'state_code', 'city', 'address', 'phone', 'email', 'invoice_address', 'invoice_phone', 'invoice_email', 'challan_address', 'challan_phone', 'challan_email', 'receipt_address', 'receipt_phone', 'receipt_email'],
    f => { f.onsubmit = (orig => async e => { e.preventDefault(); const o = {}; ['company_name', 'gstin', 'pan', 'tagline', 'state_code', 'city', 'address', 'phone', 'email', 'invoice_address', 'invoice_phone', 'invoice_email', 'challan_address', 'challan_phone', 'challan_email', 'receipt_address', 'receipt_phone', 'receipt_email'].forEach(k => o[k] = f[k].value); o.state = STATES[o.state_code] || ''; await guard(async () => { SET = await put('settings', o); toast('Settings saved', 'ok'); }); })(); });
  else if (tab === 'bank') saveForm(`<h3>Bank details (printed on invoices)</h3><div class="fgrid c2">${I('Bank Name', 'bank_name')}${I('Account Holder Name', 'bank_holder')}${I('Account Number', 'bank_account')}${I('IFSC Code', 'bank_ifsc')}${I('Branch', 'bank_branch')}<label class="f"><span>Show bank details on invoice</span><select name="show_bank_on_invoice"><option value="1" ${S.show_bank_on_invoice === '1' ? 'selected' : ''}>Yes</option><option value="0" ${S.show_bank_on_invoice !== '1' ? 'selected' : ''}>No</option></select></label></div>`, ['bank_name', 'bank_holder', 'bank_account', 'bank_ifsc', 'bank_branch', 'show_bank_on_invoice']);
  else if (tab === 'numbering') saveForm(`<h3>Numbering, financial year &amp; GST</h3><div class="fgrid">${I('Invoice Prefix', 'invoice_prefix')}${I('Challan Prefix', 'challan_prefix')}${I('Receipt Prefix', 'receipt_prefix')}${I('Credit Note Prefix', 'credit_note_prefix')}${I('Debit Note Prefix', 'debit_note_prefix')}
    ${sel('Financial Year starts in', 'fy_start_month', [[4, 'April (India standard)'], [1, 'January'], [7, 'July'], [10, 'October']], S.fy_start_month)}${I('Default Payment Terms (days)', 'default_terms_days', { type: 'number' })}${I('Default GST %', 'default_gst')}
    ${I('GST rates list (comma separated)', 'gst_rates', { cls: 'span2' })}${I('Units list (comma separated)', 'units', { cls: 'span2' })}</div><div class="hint" style="margin-top:8px">Invoice numbers look like <b>${esc(S.invoice_prefix)}/26-27/0001</b> and restart every financial year. Changing a prefix affects only new documents. Old invoices keep their numbers and amounts.</div>`,
    ['invoice_prefix', 'challan_prefix', 'receipt_prefix', 'credit_note_prefix', 'debit_note_prefix', 'fy_start_month', 'default_terms_days', 'default_gst', 'gst_rates', 'units']);
  else if (tab === 'design') saveForm(`<h3>Invoice design</h3><div class="fgrid">${I('Invoice Title', 'invoice_title')}${inp('Accent colour', 'invoice_accent', S.invoice_accent, { type: 'color' })}${I('Copy labels (3, comma separated)', 'invoice_copies', { cls: 'span2' })}${area('Terms & Conditions', 'invoice_terms', S.invoice_terms, { cls: 'span2', a: { rows: 5 } })}${area('Declaration', 'invoice_declaration', S.invoice_declaration, { cls: 'span2', a: { rows: 5 } })}</div>
    <h3 style="margin-top:18px">Challan design</h3><div class="fgrid">${I('Challan Title', 'challan_title')}${inp('Accent colour', 'challan_accent', S.challan_accent, { type: 'color' })}${sel('Taka columns per page', 'challan_columns', [2, 3, 4, 5], S.challan_columns)}</div>`,
    ['invoice_title', 'invoice_accent', 'invoice_copies', 'invoice_terms', 'invoice_declaration', 'challan_title', 'challan_accent', 'challan_columns']);
  else if (tab === 'images') {
    $('#sb').innerHTML = `<h3>Company Logo &amp; Digital Signature</h3><div class="grid2">${['logo', 'signature'].map(k => `<div><b style="text-transform:capitalize">${k}</b><div style="margin:10px 0;min-height:70px;border:1px dashed #bbb;padding:8px">${S[k] ? `<img src="${S[k]}" style="max-height:80px;max-width:100%">` : '<span class="hint">None uploaded</span>'}</div><input type="file" accept="image/png,image/jpeg" data-k="${k}"> ${S[k] ? `<button class="btn sm danger" data-rm="${k}">Remove</button>` : ''}</div>`).join('')}</div><div class="hint" style="margin-top:10px">PNG or JPG, under 1 MB. Use a transparent PNG for the signature.</div>`;
    $$('input[type=file]').forEach(i => i.onchange = () => { const fl = i.files[0]; if (!fl) return; if (fl.size > 1000000) return toast('Image is larger than 1 MB', 'bad'); const rd = new FileReader(); rd.onload = async () => { await guard(async () => { SET = await put('settings', { [i.dataset.k]: rd.result }); toast('Saved', 'ok'); router(); }); }; rd.readAsDataURL(fl); });
    $$('[data-rm]').forEach(b => b.onclick = async () => { await put('settings', { [b.dataset.rm]: '' }); router(); });
  } else if (tab === 'users') {
    const us = await api('users');
    $('#sb').innerHTML = `<div class="bar"><h3>Users &amp; roles</h3><span class="sp"></span><button class="btn primary" id="nu">+ Add User</button></div>${table([{ h: 'Username', f: r => esc(r.username) }, { h: 'Name', f: r => esc(r.name) }, { h: 'Role', f: r => esc(r.role) }, { h: 'Active', f: r => r.active ? 'Yes' : 'No' }, { h: '', cls: 'act', f: r => `<button class="btn sm" data-eu="${r.id}">Edit / Reset password</button>` }], us)}
      <div class="hint" style="margin-top:8px"><b>Admin</b>: everything including settings, cancel invoices, delete. <b>Staff</b>: create/edit invoices, challans, receipts, customers. <b>Viewer</b>: read-only.</div>`;
    const uform = u => { const m = modal({ title: u ? 'Edit user ' + u.username : 'Add user', body: `<form id="uf"><div class="fgrid c2">${u ? '' : inp('Username', 'username', '', { req: 1 })}${inp('Full name', 'name', u?.name || '')}${sel('Role', 'role', ['admin', 'staff', 'viewer'], u?.role || 'staff')}${u ? sel('Active', 'active', [['1', 'Active'], ['0', 'Disabled']], u.active ? '1' : '0') : ''}${inp(u ? 'New password (leave blank to keep)' : 'Password (min 6)', 'password', '', { type: 'password', req: !u })}</div><div class="formfoot"><button class="btn primary">Save</button></div></form>` });
      $('#uf', m.el).onsubmit = async e => { e.preventDefault(); const o = formObj(e.target); if ('active' in o) o.active = o.active === '1'; await guard(async () => { await (u ? put('users/' + u.id, o) : post('users', o)); m.close(); toast('User saved', 'ok'); router(); }); }; };
    $('#nu').onclick = () => uform(null); $$('[data-eu]').forEach(b => b.onclick = () => uform(us.find(x => x.id == b.dataset.eu)));
  } else if (tab === 'backup') {
    const bk = await api('backups');
    $('#sb').innerHTML = `<h3>Database backup</h3><p>A backup is made automatically every day the software is opened (last 30 kept in the <b>backups</b> folder). You can also take one now or download a copy to a pen drive / email.</p>
      <div class="bar"><button class="btn primary" id="bn">Backup now</button><a class="btn gold" href="/api/backups/download">Download backup file</a></div>${table([{ h: 'File', f: r => esc(r.name) }, { h: 'Size', cls: 'num', f: r => (r.size / 1024).toFixed(0) + ' KB' }, { h: '', cls: 'act', f: r => `<a class="btn sm" href="/api/backups/${encodeURIComponent(r.name)}">Download</a>` }], bk)}
      <div class="hint" style="margin-top:8px">To restore: close the software, copy a backup file into the <b>data</b> folder, rename it to <b>billing.db</b> (replace the old one), and start again.</div>`;
    $('#bn').onclick = async () => { await guard(async () => { await post('backups', {}); toast('Backup created', 'ok'); router(); }); };
  } else if (tab === 'audit') {
    $('#sb').innerHTML = `<div class="bar"><h3>Audit log</h3><span class="sp"></span><input id="aq" class="search" placeholder="Search user, action, entity..."></div><div id="al"></div>`;
    const la = async () => { const rows = await api('audit' + qs({ q: $('#aq').value })); $('#al').innerHTML = table([{ h: 'When (UTC)', f: r => esc(r.ts) }, { h: 'User', f: r => esc(r.user) }, { h: 'Action', f: r => esc(r.action) }, { h: 'Record', f: r => esc(r.entity + (r.entity_id ? ' #' + r.entity_id : '')) }, { h: 'Details', f: r => `<span class="hint">${esc(r.detail)}</span>` }], rows); };
    la(); $('#aq').oninput = debounce(la);
  } else if (tab === 'password') {
    $('#sb').innerHTML = `<h3>Change my password</h3><form id="pw" style="max-width:360px"><div class="fgrid c2" style="grid-template-columns:1fr">${inp('Current password', 'current', '', { type: 'password', req: 1 })}${inp('New password (min 6 characters)', 'password', '', { type: 'password', req: 1 })}</div><div class="formfoot"><button class="btn primary">Change password</button></div></form>`;
    $('#pw').onsubmit = async e => { e.preventDefault(); await guard(async () => { await post('change-password', formObj(e.target)); toast('Password changed', 'ok'); $('#warn').innerHTML = ''; e.target.reset(); }); };
  }
});
