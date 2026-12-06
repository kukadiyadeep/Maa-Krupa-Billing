/* ================= INVOICES ================= */
const inWords = (() => {
  const O = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const T = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = n => n < 20 ? O[n] : T[Math.floor(n / 10)] + (n % 10 ? ' ' + O[n % 10] : '');
  const w = n => { if (n === 0) return 'Zero'; const p = []; const cr = Math.floor(n / 1e7); n %= 1e7; const la = Math.floor(n / 1e5); n %= 1e5; const th = Math.floor(n / 1e3); n %= 1e3; const hu = Math.floor(n / 100); const re = n % 100;
    if (cr) p.push(w(cr) + ' Crore'); if (la) p.push(two(la) + ' Lakh'); if (th) p.push(two(th) + ' Thousand'); if (hu) p.push(O[hu] + ' Hundred'); if (re) p.push(two(re)); return p.join(' '); };
  return a => { a = Math.abs(round2(a)); const r = Math.floor(a), ps = Math.round((a - r) * 100); return 'Rupees ' + w(r) + (ps ? ' and ' + two(ps) + ' Paise' : '') + ' Only'; };
})();

route(/^\/invoices$/, 'Tax Invoices', async (_, p) => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search invoice no, party, challan, GSTIN..."><select id="status"><option value="">Active only</option><option value="cancelled">Cancelled</option><option value="all">All</option></select>
    <select id="ps"><option value="">Any payment status</option><option>Paid</option><option>Partially Paid</option><option>Unpaid</option><option>Overdue</option></select>${rangeBar('rg', 'all')}<span class="sp"></span>
    <button class="btn" id="realloc">Sync Payments</button>
    ${can('staff') ? '<a class="btn primary" href="#/invoices/new">+ New Invoice</a>' : ''}</div><div id="list"></div>`;
  const load = async () => {
    const rows = await api('invoices' + qs({ q: $('#q').value, status: $('#status').value, pay_status: $('#ps').value, ...rangeParams('rg') }));
    const live = rows.filter(r => r.status === 'active');
    const t = k => round2(live.reduce((s, r) => s + r[k], 0));
    $('#list').innerHTML = table([
      { h: 'Invoice No.', f: r => `<a class="nm" href="#/invoices/${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Party', f: r => esc(r.party_name) },
      { h: 'Taxable', cls: 'num', f: r => fmt(r.taxable) }, { h: 'GST', cls: 'num', f: r => fmt(r.cgst + r.sgst + r.igst) }, { h: 'Total', cls: 'num', f: r => `<b>${fmt(r.total)}</b>` },
      { h: 'Balance', cls: 'num', f: r => fmt(r.balance) }, { h: 'Due', f: r => dmy(r.due_date) }, { h: 'Status', f: r => chip(r.pay_status) },
      { h: '', cls: 'act', f: r => `<button class="btn sm" data-act="inv-pdf" data-id="${r.id}">PDF</button> ${can('staff') && r.status === 'active' ? `<a class="btn sm" href="#/invoices/${r.id}/edit">Edit</a>` : ''}` }], rows,
      { rowCls: r => r.status === 'cancelled' ? 'dim' : '', foot: rows.length ? `<tr class="tot"><td colspan="3">TOTAL (active invoices)</td><td class="num">${fmt(t('taxable'))}</td><td class="num">${fmt(round2(live.reduce((s, r) => s + r.cgst + r.sgst + r.igst, 0)))}</td><td class="num">${fmt(t('total'))}</td><td class="num">${fmt(t('balance'))}</td><td colspan="3"></td></tr>` : '' });
  };
  load(); $('#q').oninput = debounce(load); $('#status').onchange = $('#ps').onchange = load; bindRange('rg', load);
  if ($('#realloc')) $('#realloc').onclick = async () => { await post('reallocate', {}); toast('Payments synced successfully', 'ok'); load(); };
});
act('inv-pdf', d => pdfModal(`/api/invoices/${d.id}/pdf`, 'Invoice'));

async function invoiceForm(id, p) {
  const [custs, prods] = await Promise.all([api('customers'), api('products')]);
  let src = null, challan = null, cust = null;
  if (id) src = await api('invoices/' + id); else if (p.from) src = await api('invoices/' + p.from);
  if (p.challan) challan = await api('challans/' + p.challan);
  if (src && id && src.status === 'cancelled') throw new Error('Cancelled invoice cannot be edited.');
  const nextNo = id ? src.number : (await api('invoices/next-number')).number;
  const d0 = id ? src.date : today();
  const items0 = src ? src.items : challan ? [{ description: [challan.item_name, challan.marka && 'Marka ' + challan.marka, challan.lot_no && 'Lot ' + challan.lot_no].filter(Boolean).join(' / '), hsn: '', qty: challan.total_meters, unit: 'Meters', rate: 0, disc_pct: 0, gst_pct: +SET.default_gst || 5 }] : [{ gst_pct: +SET.default_gst || 5, unit: units()[0] }];
  $('#view').innerHTML = `<form id="invf">
  <div class="panel"><h3>${id ? 'Edit Invoice ' + esc(src.number) : 'New Tax Invoice'}</h3><div class="fgrid">
    ${inp('Invoice No. (automatic)', 'number', nextNo, { a: { readonly: true } })}${inp('Invoice Date', 'date', d0, { type: 'date', req: 1 })}${inp('Due Date', 'due_date', id ? src.due_date : '', { type: 'date' })}
    <label class="f"><span>Party / Customer <b>*</b></span><input id="custIn" list="custList" placeholder="Type to search customer..." autocomplete="off" required></label>
    <datalist id="custList">${custs.map(c => `<option value="${esc(c.name)}">`).join('')}</datalist>
    <div class="span4 hint" id="custHint"></div>
    ${inp('Customer GSTIN', 'gstin', src?.gstin || '', { a: { maxlength: 15, style: 'text-transform:uppercase' } })}${sel('State / Place of Supply', 'state_code', stateOpts(), src?.state_code || SET.state_code)}${inp('Broker Name', 'broker', src?.broker || '')}
    ${sel('Tax Treatment', 'tax_mode', [['auto', 'Normal GST (CGST+SGST / IGST by state)'], ['export_lut', 'Export under LUT (no GST)']], src?.tax_mode || 'auto')}
    ${area('Billing Address', 'billing_address', src?.billing_address || '', { cls: 'span2' })}${area('Shipping Address', 'shipping_address', src?.shipping_address || '', { cls: 'span2' })}
    ${inp('Challan Number', 'challan_no', challan ? challan.number : (id ? src.challan_no : '') || '', { a: { list: 'chList' } })}<datalist id="chList"></datalist>${inp('E-Way Bill No. (12 digits)', 'eway_no', src?.eway_no || '', { a: { maxlength: 12 } })}${inp('Transporter Name', 'transporter', src?.transporter || '')}${inp('Transporter ID', 'transporter_id', src?.transporter_id || '', { a: { maxlength: 15 } })}
    ${inp('Vehicle Number', 'vehicle_no', src?.vehicle_no || '', { a: { style: 'text-transform:uppercase' } })}${area('Notes (optional)', 'notes', src?.notes || '', { cls: 'span3' })}
  </div></div>
  <div class="panel"><h3>Product Details</h3><datalist id="prodList">${prods.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>
    <div class="tw items"><table id="items"><thead><tr><th>#</th><th style="min-width:220px">Description</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Disc %</th><th>Taxable</th><th>GST %</th><th>GST Amt</th><th>Total</th><th></th></tr></thead><tbody></tbody></table></div>
    <div class="bar" style="margin-top:10px"><button type="button" class="btn" id="addRow">+ Add Product Line</button></div>
    <div class="totbox" id="tot"></div></div>
  <div class="formfoot"><a class="btn" href="${id ? '#/invoices/' + id : '#/invoices'}">Cancel</a><button class="btn primary" type="submit">Save Invoice</button></div></form>`;
  const f = $('#invf'), tb = $('#items tbody');
  const rate = (r, k) => $('.' + k, r);
  let linkedChallan = challan ? challan.id : (src && src.challan_id) || '';
  const addRow = it => {
    const tr = document.createElement('tr'); if (it.product_id) tr.dataset.pid = it.product_id;
    tr.innerHTML = `<td class="sn"></td><td><input class="desc" list="prodList" value="${esc(it.description || '')}" placeholder="Product / description" required></td><td><input class="hsn" value="${esc(it.hsn || '')}" style="width:80px"></td>
      <td><input class="qty" type="number" step="any" min="0" value="${it.qty ?? ''}" style="width:90px"></td><td><select class="unit" style="width:84px">${units().map(u => `<option ${u === (it.unit || units()[0]) ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></td>
      <td><input class="rate" type="number" step="any" min="0" value="${it.rate ?? ''}" style="width:90px"></td><td><input class="disc" type="number" step="any" min="0" max="100" value="${it.disc_pct || ''}" style="width:64px"></td>
      <td class="ro tx num"></td><td><select class="gst" style="width:70px">${[...new Set([...gstRates(), String(it.gst_pct ?? SET.default_gst)])].map(g => `<option ${parseFloat(g) === parseFloat(it.gst_pct ?? SET.default_gst) ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td class="ro ga num"></td><td class="ro tt num"></td><td><button type="button" class="btn sm danger rm" tabindex="-1">&times;</button></td>`;
    tb.appendChild(tr);
    $('.desc', tr).onchange = e => { const pr = prods.find(x => x.name.toLowerCase() === e.target.value.trim().toLowerCase()); if (pr) { tr.dataset.pid = pr.id; $('.hsn', tr).value = pr.hsn || ''; $('.unit', tr).value = pr.unit; if (!num($('.rate', tr).value)) $('.rate', tr).value = pr.selling_rate || ''; $('.gst', tr).value = [...$('.gst', tr).options].some(o => parseFloat(o.value) === pr.gst_rate) ? String(pr.gst_rate).replace(/\.0$/, '') : $('.gst', tr).value; recalc(); } };
    $('.rm', tr).onclick = () => { if (tb.children.length > 1) { tr.remove(); recalc(); } };
    recalc();
  };
  function supply() { return f.tax_mode.value === 'export_lut' ? 'export' : (f.state_code.value && f.state_code.value !== SET.state_code ? 'inter' : 'intra'); }
  function recalc() {
    const sp = supply(); let sub = 0, dis = 0, tx = 0, tax = 0;
    [...tb.children].forEach((tr, i) => {
      $('.sn', tr).textContent = i + 1;
      const g = round2(num($('.qty', tr).value) * num($('.rate', tr).value)), dc = round2(g * Math.min(100, num($('.disc', tr).value)) / 100), tv = round2(g - dc);
      const ga = sp === 'export' ? 0 : round2(tv * num($('.gst', tr).value) / 100);
      $('.tx', tr).textContent = fmt(tv); $('.ga', tr).textContent = fmt(ga); $('.tt', tr).textContent = fmt(tv + ga);
      sub += g; dis += dc; tx += tv; tax += ga;
    });
    sub = round2(sub); dis = round2(dis); tx = round2(tx); tax = round2(tax);
    const cg = sp === 'intra' ? round2(tax / 2) : 0, sg = sp === 'intra' ? round2(tax - cg) : 0, ig = sp === 'inter' ? tax : 0;
    const grand = round2(tx + tax), total = Math.round(grand), ro = round2(total - grand);
    $('#tot').innerHTML = `<div><span>Subtotal</span><span>${fmt(sub)}</span></div><div><span>Discount</span><span>- ${fmt(dis)}</span></div><div><span>Taxable Value</span><span>${fmt(tx)}</span></div>
      ${sp === 'intra' ? `<div><span>CGST</span><span>${fmt(cg)}</span></div><div><span>SGST</span><span>${fmt(sg)}</span></div>` : sp === 'inter' ? `<div><span>IGST</span><span>${fmt(ig)}</span></div>` : '<div><span>GST</span><span>0.00 (Export / LUT)</span></div>'}
      <div><span>Round Off</span><span>${fmt(ro)}</span></div><div class="gt"><span>Grand Total</span><span>${rs(total)}</span></div><div class="hint" style="display:block;text-align:right">${inWords(total)}</div>
      <div class="hint" style="display:block;text-align:right">${sp === 'intra' ? 'Same state: CGST + SGST applied' : sp === 'inter' ? 'Other state: IGST applied' : 'Export under LUT: no tax'}</div>`;
  }
  items0.forEach(addRow);
  $('#addRow').onclick = () => { addRow({ gst_pct: +SET.default_gst || 5, unit: units()[0] }); $('.desc', tb.lastChild).focus(); };
  tb.addEventListener('input', recalc); f.state_code.onchange = f.tax_mode.onchange = recalc;
  const dueFrom = () => { const c = findCust(); if (c && f.date.value) { const d = new Date(f.date.value); d.setDate(d.getDate() + (c.credit_days ?? 30)); f.due_date.value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; } };
  const findCust = () => custs.find(c => c.name.toLowerCase() === $('#custIn').value.trim().toLowerCase());
  async function setCust(c, fill = true) {
    cust = c;
    if (fill) { f.gstin.value = c.gstin || ''; f.billing_address.value = c.billing_address || ''; f.shipping_address.value = c.shipping_address || ''; f.state_code.value = c.state_code || SET.state_code; if (!f.broker.value) f.broker.value = c.broker || ''; dueFrom(); recalc(); }
    $('#custHint').innerHTML = `Outstanding: <b>${rs(c.outstanding)}</b>${c.credit_limit ? ` &nbsp; Credit limit: ${rs(c.credit_limit)}` : ''} &nbsp; Terms: ${c.credit_days} days${c.outstanding > 0 && c.overdue_days ? ` &nbsp; <span style="color:var(--bad)">Overdue ${c.overdue_days} days</span>` : ''}`;
    const chs = await api('challans' + qs({ customer_id: c.id }));
    $('#chList').innerHTML = chs.map(x => `<option value="${esc(x.number)}">${esc(x.item_name || '')} ${x.total_meters} m</option>`).join('');
  }
  $('#custIn').onchange = () => { const c = findCust(); if (c) setCust(c); else $('#custHint').textContent = 'Customer not found - add it in Customers first.'; };
  f.date.onchange = () => { if (!id) dueFrom(); };
  f.gstin.onchange = () => { const g = f.gstin.value.trim().toUpperCase(); f.gstin.value = g; if (/^\d{2}/.test(g) && STATES[g.slice(0, 2)]) { f.state_code.value = g.slice(0, 2); recalc(); } };
  f.challan_no.onchange = async () => { const chs = await api('challans' + qs({ q: f.challan_no.value })); const m = chs.find(x => x.number === f.challan_no.value.trim()); linkedChallan = m ? m.id : ''; };
  const c0 = src ? custs.find(c => c.id === src.customer_id) : p.customer ? custs.find(c => String(c.id) === p.customer) : challan ? custs.find(c => c.id === challan.customer_id || c.name.toLowerCase() === (challan.party_name || '').toLowerCase()) : null;
  if (c0) { $('#custIn').value = c0.name; await setCust(c0, !src); if (src && id) { $('#custHint').insertAdjacentHTML('beforeend', ' &nbsp;(outstanding includes this invoice)'); } else if (src) { dueFrom(); } }
  if (!id && !src) dueFrom();
  if (challan && !c0) toast('Challan party is not in the customers list - select/add the customer', 'bad');
  f.onsubmit = async e => {
    e.preventDefault();
    const c = findCust(); if (!c) return toast('Please select a valid customer from the list', 'bad');
    const body = { ...formObj(f), customer_id: c.id, party_name: c.name, challan_id: linkedChallan || null,
      items: [...tb.children].map(tr => ({ product_id: tr.dataset.pid || null, description: $('.desc', tr).value, hsn: $('.hsn', tr).value, qty: $('.qty', tr).value, unit: $('.unit', tr).value, rate: $('.rate', tr).value, disc_pct: $('.disc', tr).value, gst_pct: $('.gst', tr).value })) };
    delete body.number;
    const btn = $('button[type=submit]', f); btn.disabled = true;
    try {
      let r;
      try { r = await (id ? put('invoices/' + id, body) : post('invoices', body)); }
      catch (err) { if (err.data && err.data.code === 'CREDIT_LIMIT') { if (await confirmBox(err.message + '. Save anyway?', 'Save anyway')) { body.force = true; r = await (id ? put('invoices/' + id, body) : post('invoices', body)); } else { btn.disabled = false; return; } } else throw err; }
      toast('Invoice saved' + (r.number ? ': ' + r.number : ''), 'ok'); go('#/invoices/' + r.id);
    } catch (err) { fail(err); btn.disabled = false; }
  };
}
route(/^\/invoices\/new$/, 'New Tax Invoice', (_, p) => invoiceForm(null, p));
route(/^\/invoices\/(\d+)\/edit$/, 'Edit Invoice', ([id], p) => invoiceForm(id, p));
route(/^\/invoices\/(\d+)$/, 'Tax Invoice', async ([id]) => {
  const i = await api('invoices/' + id);
  const cu = await api('customers/' + i.customer_id);
  const hist = await api('history/invoice/' + id);
  $('#view').innerHTML = `<div class="bar"><h2 style="margin-right:10px">${esc(i.number)}</h2>${chip(i.pay_status)}<span class="sp"></span><a class="btn" href="#/invoices">&larr; All invoices</a>
    <select id="copy"><option value="original">Original copy</option><option value="duplicate">Duplicate copy</option><option value="transporter">Transporter copy</option><option value="all">All 3 copies</option></select>
    <a class="btn primary" id="dl">Download PDF</a><a class="btn" id="pr" target="_blank">Print</a>
    <button class="btn gold" id="wa">WhatsApp</button><button class="btn" id="em">Email</button>
    ${can('staff') ? `<a class="btn" href="#/invoices/new?from=${i.id}">Duplicate</a>` : ''}${can('staff') && i.status === 'active' ? `<a class="btn" href="#/invoices/${i.id}/edit">Edit</a><a class="btn" href="#/receipts?new=1&customer=${i.customer_id}">Receive Payment</a>` : ''}
    ${can('admin') && i.status === 'active' ? '<button class="btn danger" id="cx">Cancel Invoice</button>' : ''}</div>
  ${i.status === 'cancelled' ? `<div class="banner" style="background:#fde8e8;border-color:#e4a5a5">This invoice was CANCELLED on ${esc(i.cancelled_at || '')}. Reason: ${esc(i.cancel_reason || '')}. It is excluded from sales and outstanding.</div><br>` : ''}
  <div class="grid2"><div class="panel"><h3>Details</h3><div class="kv"><div>Party</div><div>${esc(i.party_name)}</div><div>GSTIN</div><div>${esc(i.gstin || '-')}</div><div>Date / Due</div><div>${dmy(i.date)} / ${dmy(i.due_date)}</div>
    <div>Challan / E-way</div><div>${esc(i.challan_no || '-')} / ${esc(i.eway_no || '-')}</div><div>Transport</div><div>${esc(i.transporter || '-')} ${esc(i.vehicle_no || '')}</div>
    <div>Taxable</div><div>${rs(i.taxable)}</div><div>GST</div><div>${i.supply_type === 'intra' ? `CGST ${fmt(i.cgst)} + SGST ${fmt(i.sgst)}` : `IGST ${fmt(i.igst)}`}</div><div>Total</div><div><b>${rs(i.total)}</b></div>
    <div>Received / Credited</div><div>${rs(i.paid + i.credited)}</div><div>Balance</div><div><b>${rs(i.balance)}</b></div></div>
    <h3 style="margin-top:14px">Payments against this invoice</h3>${table([{ h: 'Receipt', f: r => `<a class="nm" href="#/receipts?view=${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Mode', f: r => esc(r.mode) }, { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }], i.receipts, { empty: 'No payment received yet.' })}
    <h3 style="margin-top:14px">History (audit)</h3>${table([{ h: 'When', f: r => esc(r.ts) }, { h: 'User', f: r => esc(r.user) }, { h: 'Action', f: r => esc(r.action) }, { h: 'Details', f: r => `<span class="hint">${esc(r.detail)}</span>` }], hist)}</div>
  <div class="panel"><iframe class="pdf" id="pv" src="/api/invoices/${i.id}/pdf?copy=original"></iframe></div></div>`;
  const url = () => `/api/invoices/${i.id}/pdf?copy=${$('#copy').value}`;
  const sync = () => { $('#pv').src = url(); $('#dl').href = url() + '&download=1'; $('#pr').href = url(); };
  $('#copy').onchange = sync; sync();
  const msg = () => `Dear ${i.party_name},\nInvoice ${i.number} dated ${dmy(i.date)} from ${SET.company_name}.\nInvoice amount: ${rs(i.total)}\nBalance due: ${rs(i.balance)} (due date ${dmy(i.due_date)})\nThank you for your business.`;
  $('#wa').onclick = () => { const a = document.createElement('a'); a.href = url() + '&download=1'; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); toast('Invoice PDF downloaded - attach it in the WhatsApp chat that opens', 'ok'); setTimeout(() => openWhatsApp(cu.whatsapp || cu.mobile, msg()), 600); };
  $('#em').onclick = () => { const a = document.createElement('a'); a.href = url() + '&download=1'; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); toast('PDF downloaded - attach it to the email that opens', 'ok'); setTimeout(() => { location.href = `mailto:${cu.email || ''}?subject=${encodeURIComponent('Invoice ' + i.number + ' - ' + SET.company_name)}&body=${encodeURIComponent(msg())}`; }, 600); };
  if ($('#cx')) $('#cx').onclick = async () => { const r = await askReason('Cancel invoice ' + i.number, 'Reason for cancellation'); if (!r) return; await guard(async () => { await post(`invoices/${i.id}/cancel`, { reason: r }); toast('Invoice cancelled', 'ok'); router(); }); };
});

/* ================= MILL CHALLANS ================= */
const CH_STATUS = ['Sent', 'Received', 'Pending', 'Completed'];
route(/^\/challans$/, 'Mill Send Challans', async () => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search challan, party, lot, marka, L.R., batch..."><select id="st"><option value="">All statuses</option>${CH_STATUS.map(s => `<option>${s}</option>`).join('')}</select>${rangeBar('rg', 'all')}<span class="sp"></span>
    <a class="btn" href="/api/reports/challan?format=xlsx">Excel</a>${can('staff') ? '<a class="btn primary" href="#/challans/new">+ New Challan</a>' : ''}</div><div id="list"></div>`;
  const load = async () => {
    const rows = await api('challans' + qs({ q: $('#q').value, status: $('#st').value, ...rangeParams('rg') }));
    $('#list').innerHTML = table([
      { h: 'Challan', f: r => `<a class="nm" href="#/challans/${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Party / Mill', f: r => esc(r.party_name) }, { h: 'Item', f: r => esc(r.item_name) },
      { h: 'Lot', f: r => esc(r.lot_no) }, { h: 'Marka', f: r => esc(r.marka) }, { h: 'Taka', cls: 'num', f: r => r.total_taka }, { h: 'Meters', cls: 'num', f: r => fmt(r.total_meters) },
      { h: 'Status', f: r => can('staff') ? `<select data-act="ch-status" data-id="${r.id}" style="width:auto;padding:3px 6px">${CH_STATUS.map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select>` : chip(r.status) },
      { h: 'Invoice', f: r => r.invoice_id ? `<a href="#/invoices/${r.invoice_id}">${esc(r.invoice_no)}</a>` : '' },
      { h: '', cls: 'act', f: r => `<button class="btn sm" data-act="ch-pdf" data-id="${r.id}">PDF</button> ${can('staff') ? `<a class="btn sm" href="#/challans/${r.id}/edit">Edit</a>` : ''}` }], rows,
      { foot: rows.length ? `<tr class="tot"><td colspan="6">TOTAL</td><td class="num">${rows.reduce((s, r) => s + r.total_taka, 0)}</td><td class="num">${fmt(rows.reduce((s, r) => s + r.total_meters, 0))}</td><td colspan="3"></td></tr>` : '' });
  };
  load(); $('#q').oninput = debounce(load); $('#st').onchange = load; bindRange('rg', load);
});
act('ch-pdf', d => pdfModal(`/api/challans/${d.id}/pdf`, 'Mill Send Challan'));
document.addEventListener('change', async e => { const s = e.target.closest('select[data-act="ch-status"]'); if (s) await guard(async () => { await put(`challans/${s.dataset.id}/status`, { status: s.value }); toast('Status updated', 'ok'); }); });

async function challanForm(id, p) {
  const custs = await api('customers');
  const c = id ? await api('challans/' + id) : {};
  $('#view').innerHTML = `<form id="chf"><div class="panel"><h3>${id ? 'Edit Challan ' + esc(c.number) : 'New Mill Send Challan'}</h3><div class="fgrid">
    ${inp('Challan No.', 'number', id ? c.number : 'Automatic', { a: { readonly: true } })}${inp('Challan Date', 'date', c.date || today(), { type: 'date', req: 1 })}
    <label class="f span2"><span>Customer / Mill Name <b>*</b></span><input name="party_name" id="pn" list="custList" value="${esc(c.party_name || '')}" autocomplete="off" required></label><datalist id="custList">${custs.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>
    ${area('Customer Address', 'address', c.address || '', { cls: 'span2' })}${inp('Customer GSTIN', 'gstin', c.gstin || '', { a: { maxlength: 15, style: 'text-transform:uppercase' } })}${inp('Agent Name', 'agent', c.agent || '')}
    ${inp('Item Name', 'item_name', c.item_name || '')}${inp('Master Name', 'master_name', c.master_name || '')}${inp('Program', 'program', c.program || '')}${inp('Lot Number', 'lot_no', c.lot_no || '')}
    ${inp('Marka', 'marka', c.marka || '')}${inp('Transport', 'transport', c.transport || '')}${inp('L.R. Number', 'lr_no', c.lr_no || '')}${inp('Batch Number', 'batch_no', c.batch_no || '')}
    ${sel('Status', 'status', CH_STATUS, c.status || 'Sent')}${area('Remark', 'remark', c.remark || '', { cls: 'span3' })}</div></div>
  <div class="panel"><h3>Taka Details</h3><div class="grid2"><div><div class="tw items" style="max-height:460px"><table id="tk"><thead><tr><th>#</th><th>Taka Number</th><th>Meters</th><th></th></tr></thead><tbody></tbody></table></div>
    <div class="bar" style="margin-top:8px"><button type="button" class="btn" id="add1">+ Add Row</button><button type="button" class="btn" id="add10">+ Add 10 Rows</button></div></div>
    <div><label class="f"><span>Quick entry: paste many rows (Taka No and Meters, one per line - works with Excel copy/paste). If only meters are pasted, taka numbers are numbered automatically.</span><textarea id="paste" rows="8" placeholder="1001  112.50&#10;1002  108.25&#10;..."></textarea></label>
    <div class="bar" style="margin-top:8px"><button type="button" class="btn" id="doPaste">Add pasted rows</button></div>
    <div class="calc" style="margin-top:12px"><div>Total Taka: <b id="tT">0</b></div><div>Total Meters: <b id="tM">0.00</b></div></div></div></div></div>
  <div class="formfoot"><a class="btn" href="${id ? '#/challans/' + id : '#/challans'}">Cancel</a><button class="btn primary" type="submit">Save Challan</button></div></form>`;
  const f = $('#chf'), tb = $('#tk tbody');
  const recalc = () => { let n = 0, m = 0; [...tb.children].forEach((tr, i) => { $('.sn', tr).textContent = i + 1; const v = num($('.mt', tr).value); if ($('.tn', tr).value.trim() || v) n++; m += v; }); $('#tT').textContent = n; $('#tM').textContent = fmt(m); };
  const addRow = (t = {}, focus) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="sn"></td><td><input class="tn" value="${esc(t.taka_no || '')}"></td><td><input class="mt" type="number" step="0.01" min="0" value="${t.meters ?? ''}"></td><td><button type="button" class="btn sm danger rm" tabindex="-1">&times;</button></td>`;
    tb.appendChild(tr);
    $('.rm', tr).onclick = () => { tr.remove(); recalc(); };
    $('.mt', tr).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (!tr.nextSibling) addRow({}); $('.tn', tr.nextSibling).focus(); } };
    $('.tn', tr).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('.mt', tr).focus(); } };
    if (focus) $('.tn', tr).focus(); recalc();
  };
  (c.taka && c.taka.length ? c.taka : Array(10).fill({})).forEach(t => addRow(t));
  tb.addEventListener('input', recalc);
  $('#add1').onclick = () => addRow({}, true); $('#add10').onclick = () => { for (let i = 0; i < 10; i++) addRow({}); };
  $('#doPaste').onclick = () => {
    const lines = $('#paste').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean); if (!lines.length) return;
    [...tb.children].filter(tr => !$('.tn', tr).value && !$('.mt', tr).value).forEach(tr => tr.remove());
    let next = tb.children.length + 1;
    lines.forEach(l => { const parts = l.split(/[\t,;\s]+/).filter(Boolean); if (parts.length >= 2) addRow({ taka_no: parts[0], meters: parts[1] }); else addRow({ taka_no: String(next), meters: parts[0] }); next++; });
    $('#paste').value = ''; recalc();
  };
  const fill = x => { if (!x) return; if (!f.address.value) f.address.value = x.billing_address || ''; if (!f.gstin.value) f.gstin.value = x.gstin || ''; if (!f.agent.value) f.agent.value = x.broker || ''; };
  $('#pn').onchange = () => fill(custs.find(x => x.name.toLowerCase() === $('#pn').value.trim().toLowerCase()));
  if (p.customer && !id) { const x = custs.find(y => String(y.id) === p.customer); if (x) { $('#pn').value = x.name; fill(x); } }
  f.onsubmit = async e => {
    e.preventDefault();
    const o = formObj(f); delete o.number;
    const x = custs.find(y => y.name.toLowerCase() === o.party_name.trim().toLowerCase()); o.customer_id = x ? x.id : null;
    o.taka = [...tb.children].map(tr => ({ taka_no: $('.tn', tr).value, meters: $('.mt', tr).value })).filter(t => t.taka_no.trim() || t.meters);
    await guard(async () => { const r = await (id ? put('challans/' + id, o) : post('challans', o)); toast('Challan saved' + (r.number ? ': ' + r.number : ''), 'ok'); go('#/challans/' + (r.id || id)); });
  };
}
route(/^\/challans\/new$/, 'New Mill Challan', (_, p) => challanForm(null, p));
route(/^\/challans\/(\d+)\/edit$/, 'Edit Mill Challan', ([id], p) => challanForm(id, p));
route(/^\/challans\/(\d+)$/, 'Mill Send Challan', async ([id]) => {
  const c = await api('challans/' + id);
  $('#view').innerHTML = `<div class="bar"><h2 style="margin-right:10px">${esc(c.number)}</h2>${chip(c.status)}<span class="sp"></span><a class="btn" href="#/challans">&larr; All challans</a>
    <a class="btn primary" href="/api/challans/${c.id}/pdf?download=1">Download PDF</a><a class="btn" target="_blank" href="/api/challans/${c.id}/pdf">Print</a>
    ${can('staff') ? `<a class="btn" href="#/challans/${c.id}/edit">Edit</a>${c.invoice_id ? `<a class="btn" href="#/invoices/${c.invoice_id}">View Invoice</a>` : `<a class="btn gold" href="#/invoices/new?challan=${c.id}">Convert to Invoice</a>`}` : ''}
    ${can('admin') && !c.invoice_id ? '<button class="btn danger" id="dx">Delete</button>' : ''}</div>
  <div class="grid2"><div class="panel"><h3>Details</h3><div class="kv"><div>Date</div><div>${dmy(c.date)}</div><div>Party / Mill</div><div>${esc(c.party_name)}</div><div>Address</div><div>${esc(c.address)}</div><div>GSTIN</div><div>${esc(c.gstin)}</div><div>Agent</div><div>${esc(c.agent)}</div>
    <div>Item / Master</div><div>${esc(c.item_name)} / ${esc(c.master_name)}</div><div>Program / Lot</div><div>${esc(c.program)} / ${esc(c.lot_no)}</div><div>Marka / Batch</div><div>${esc(c.marka)} / ${esc(c.batch_no)}</div>
    <div>Transport / L.R.</div><div>${esc(c.transport)} / ${esc(c.lr_no)}</div><div>Total Taka</div><div><b>${c.total_taka}</b></div><div>Total Meters</div><div><b>${fmt(c.total_meters)}</b></div><div>Remark</div><div>${esc(c.remark)}</div></div></div>
  <div class="panel"><iframe class="pdf" src="/api/challans/${c.id}/pdf"></iframe></div></div>`;
  if ($('#dx')) $('#dx').onclick = async () => { if (await confirmBox('Delete this challan permanently? (Recorded in the audit log)', 'Delete')) await guard(async () => { await del('challans/' + c.id); toast('Challan deleted', 'ok'); go('#/challans'); }); };
});

/* ================= RECEIPTS ================= */
route(/^\/receipts$/, 'Payment Receipts', async (_, p) => {
  $('#view').innerHTML = `<div class="bar"><input class="search" id="q" placeholder="Search receipt, customer, txn id, cheque..."><select id="st"><option value="">Active only</option><option value="cancelled">Cancelled</option><option value="all">All</option></select>${rangeBar('rg', 'all')}<span class="sp"></span>
    <a class="btn" href="/api/reports/collection?format=xlsx">Excel</a>${can('staff') ? '<button class="btn primary" data-act="rc-new">+ New Receipt</button>' : ''}</div><div id="list"></div>`;
  const load = async () => {
    const rows = await api('receipts' + qs({ q: $('#q').value, status: $('#st').value, ...rangeParams('rg') }));
    $('#list').innerHTML = table([{ h: 'Receipt', f: r => `<a class="nm" href="#/receipts?view=${r.id}">${esc(r.number)}</a>` }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Customer', f: r => `<a href="#/customers/${r.customer_id}">${esc(r.customer_name)}</a>` },
      { h: 'Mode', f: r => esc(r.mode) }, { h: 'Reference', f: r => esc(r.txn_id || r.cheque_no || '') }, { h: 'Against invoices', f: r => `<span class="hint">${esc(r.invoices || 'On account')}</span>` }, { h: 'Amount', cls: 'num', f: r => `<b>${fmt(r.amount)}</b>` }, { h: 'Status', f: r => chip(r.status) },
      { h: '', cls: 'act', f: r => `<button class="btn sm" data-act="rc-pdf" data-id="${r.id}">PDF</button> ${can('admin') && r.status === 'active' ? `<button class="btn sm danger" data-act="rc-cancel" data-id="${r.id}">Cancel</button>` : ''}` }], rows,
      { rowCls: r => r.status === 'cancelled' ? 'dim' : '', foot: rows.length ? `<tr class="tot"><td colspan="6">TOTAL (active)</td><td class="num">${fmt(rows.filter(r => r.status === 'active').reduce((s, r) => s + r.amount, 0))}</td><td colspan="2"></td></tr>` : '' });
  };
  load(); $('#q').oninput = debounce(load); $('#st').onchange = load; bindRange('rg', load);
  window.reloadReceipts = load;
  if (p.view) { act_rcpdf(p.view); } else if (p.new && can('staff')) receiptForm(p.customer);
});
function act_rcpdf(id) { pdfModal(`/api/receipts/${id}/pdf`, 'Payment Receipt'); }
act('rc-pdf', d => act_rcpdf(d.id));
act('rc-new', () => receiptForm());
act('rc-cancel', async d => { const r = await askReason('Cancel receipt', 'Reason'); if (!r) return; await post(`receipts/${d.id}/cancel`, { reason: r }); toast('Receipt cancelled - customer outstanding restored', 'ok'); router(); });
async function receiptForm(customerId) {
  const custs = await api('customers');
  const m = modal({ title: 'New Payment Receipt', size: 'wide', body: `<form id="rf"><div class="fgrid">
    ${sel('Customer', 'customer_id', [['', '-- Select customer --'], ...custs.map(c => [c.id, `${c.name}  (due ${fmt(c.outstanding)})`])], customerId || '', { req: 1, cls: 'span2' })}${inp('Receipt Date', 'date', today(), { type: 'date', req: 1 })}${inp('Payment Amount (₹)', 'amount', '', { type: 'number', req: 1, a: { step: '0.01', min: '0.01' } })}
    ${sel('Payment Mode', 'mode', ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'], 'Bank Transfer')}${inp('Bank Name', 'bank')}${inp('Transaction ID / UTR', 'txn_id')}${inp('Cheque Number', 'cheque_no')}
    ${area('Remarks', 'remarks', '', { cls: 'span4', a: { rows: 2 } })}</div>
    <h3 style="margin:14px 0 6px">Adjust against invoices <span class="hint">(optional - one payment can settle many invoices, and an invoice can be paid in parts)</span></h3>
    <div id="open"><div class="empty">Select a customer to see unpaid invoices.</div></div>
    <div class="bar" style="margin-top:8px"><button type="button" class="btn" id="auto">Auto-allocate (oldest first)</button><span id="allocInfo" class="hint"></span></div>
    <div class="formfoot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" type="submit">Save Receipt</button></div></form>` });
  const f = $('#rf', m.el); $('[data-x]', f).onclick = m.close;
  let open = [];
  const info = () => { const a = round2($$('.al', f).reduce((s, i) => s + num(i.value), 0)), amt = num(f.amount.value); $('#allocInfo', f).innerHTML = `Adjusted: <b>${rs(a)}</b> &nbsp; Kept on account / advance: <b style="color:${amt - a < 0 ? 'var(--bad)' : 'inherit'}">${rs(amt - a)}</b>`; };
  const doAutoAlloc = () => { let left = num(f.amount.value); $$('.al', f).forEach(i => { const b = num(i.dataset.bal), v = Math.min(b, left); i.value = v > 0 ? round2(v) : ''; left = round2(left - v); }); info(); };
  const loadOpen = async () => {
    if (!f.customer_id.value) { $('#open', f).innerHTML = '<div class="empty">Select a customer to see unpaid invoices.</div>'; return; }
    open = await api('open-invoices/' + f.customer_id.value);
    $('#open', f).innerHTML = table([{ h: 'Invoice', f: r => esc(r.number) }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Due', f: r => dmy(r.due_date) }, { h: 'Invoice Amt', cls: 'num', f: r => fmt(r.total) }, { h: 'Balance', cls: 'num', f: r => fmt(r.balance) },
      { h: 'Status', f: r => chip(r.pay_status) }, { h: 'Pay now (₹)', f: r => `<input class="al" type="number" step="0.01" min="0" max="${r.balance}" data-id="${r.id}" data-bal="${r.balance}" style="width:120px">` }], open, { empty: 'No unpaid invoices - the payment will be kept on account.' });
    doAutoAlloc();
  };
  f.customer_id.onchange = loadOpen; f.amount.oninput = doAutoAlloc; f.addEventListener('input', e => { if (e.target.classList.contains('al')) info(); });
  $('#auto', f).onclick = () => { if (num(f.amount.value) <= 0) return toast('Enter the payment amount first', 'bad'); doAutoAlloc(); };
  f.onsubmit = async e => {
    e.preventDefault(); const o = formObj(f);
    o.allocations = $$('.al', f).filter(i => num(i.value) > 0).map(i => ({ invoice_id: +i.dataset.id, amount: num(i.value) }));
    await guard(async () => { const r = await post('receipts', o); m.close(); toast('Receipt saved: ' + r.number, 'ok'); if (/^#\/receipts/.test(location.hash)) { location.hash = '#/receipts'; router(); } else router(); setTimeout(() => act_rcpdf(r.id), 300); });
  };
  if (customerId) loadOpen();
}

/* ================= CREDIT / DEBIT NOTES ================= */
route(/^\/notes$/, 'Credit / Debit Notes', async () => {
  $('#view').innerHTML = `<div class="bar"><select id="ty"><option value="">All notes</option><option value="credit">Credit notes</option><option value="debit">Debit notes</option></select><span class="sp"></span>${can('staff') ? '<button class="btn primary" data-act="nt-new">+ New Note</button>' : ''}</div><div id="list"></div>
  <div class="hint" style="margin-top:8px">Credit note = reduces what the customer owes (returns, rate difference, discount). Debit note = increases it (extra charges, interest).</div>`;
  const load = async () => {
    const rows = await api('notes' + qs({ type: $('#ty').value }));
    $('#list').innerHTML = table([{ h: 'Note No.', f: r => esc(r.number) }, { h: 'Type', f: r => r.type === 'credit' ? 'Credit Note' : 'Debit Note' }, { h: 'Date', f: r => dmy(r.date) }, { h: 'Customer', f: r => esc(r.customer_name) }, { h: 'Invoice', f: r => esc(r.invoice_no || '') },
      { h: 'Amount', cls: 'num', f: r => fmt(r.amount) }, { h: 'GST %', cls: 'num', f: r => r.gst_pct }, { h: 'Reason', f: r => esc(r.reason) }, { h: 'Status', f: r => chip(r.status) },
      { h: '', cls: 'act', f: r => can('admin') && r.status === 'active' ? `<button class="btn sm danger" data-act="nt-cancel" data-id="${r.id}">Cancel</button>` : '' }], rows, { rowCls: r => r.status === 'cancelled' ? 'dim' : '' });
  };
  load(); $('#ty').onchange = load;
});
act('nt-cancel', async d => { const r = await askReason('Cancel note', 'Reason'); if (!r) return; await post(`notes/${d.id}/cancel`, { reason: r }); toast('Note cancelled', 'ok'); router(); });
act('nt-new', async () => {
  const custs = await api('customers');
  const m = modal({ title: 'New Credit / Debit Note', body: `<form id="nf"><div class="fgrid c2">${sel('Note Type', 'type', [['credit', 'Credit Note (reduces outstanding)'], ['debit', 'Debit Note (increases outstanding)']], 'credit')}${inp('Date', 'date', today(), { type: 'date', req: 1 })}
    ${sel('Customer', 'customer_id', [['', '-- Select --'], ...custs.map(c => [c.id, c.name])], '', { req: 1, cls: 'span2' })}${sel('Against Invoice (optional)', 'invoice_id', [['', '-- none --']], '', { cls: 'span2' })}
    ${inp('Amount incl. GST (₹)', 'amount', '', { type: 'number', req: 1, a: { step: '0.01', min: '0.01' } })}${sel('GST % included', 'gst_pct', ['0', ...gstRates().filter(x => x !== '0')], '0')}${area('Reason', 'reason', '', { cls: 'span2' })}</div>
    <div class="formfoot"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary" type="submit">Save Note</button></div></form>` });
  const f = $('#nf', m.el); $('[data-x]', f).onclick = m.close;
  f.customer_id.onchange = async () => { const inv = f.customer_id.value ? await api('invoices' + qs({ customer_id: f.customer_id.value })) : []; f.invoice_id.innerHTML = '<option value="">-- none --</option>' + inv.map(i => `<option value="${i.id}">${esc(i.number)} (${fmt(i.total)})</option>`).join(''); };
  f.onsubmit = async e => { e.preventDefault(); await guard(async () => { await post('notes', formObj(f)); m.close(); toast('Note saved', 'ok'); router(); }); };
});
