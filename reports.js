const { q, q1, getSettings } = require('./db');
const C = require('./calc');
const { round2, num, todayStr, fyOf, fmtDate, addDays } = require('./util');

const sum = (rows, k) => round2(rows.reduce((s, r) => s + num(r[k]), 0));
const rangeSql = (col, from, to) => {
  const w = [], p = [];
  if (from) { w.push(`${col}>=?`); p.push(from); }
  if (to) { w.push(`${col}<=?`); p.push(to); }
  return { sql: w.length ? ' AND ' + w.join(' AND ') : '', p };
};
const periodText = (from, to) => from || to ? `Period: ${from ? fmtDate(from) : 'start'} to ${to ? fmtDate(to) : 'today'}` : 'All dates';
const money = (key, label, w) => ({ key, label, type: 'money', w });

const salesCols = [{ key: 'invoices', label: 'Invoices', type: 'num', w: 0.7 }, money('subtotal', 'Subtotal', 1), money('discount', 'Discount', 0.9), money('taxable', 'Taxable', 1),
  money('cgst', 'CGST', 0.9), money('sgst', 'SGST', 0.9), money('igst', 'IGST', 0.9), money('round_off', 'Round Off', 0.7), money('total', 'Total', 1.1)];
const salesTotals = rows => ({ invoices: rows.reduce((s, r) => s + r.invoices, 0), ...Object.fromEntries(['subtotal', 'discount', 'taxable', 'cgst', 'sgst', 'igst', 'round_off', 'total'].map(k => [k, sum(rows, k)])) });
const groupSales = (expr, from, to) => {
  const r = rangeSql('date', from, to);
  return q(`SELECT ${expr} AS period, COUNT(*) invoices, SUM(subtotal) subtotal, SUM(discount) discount, SUM(taxable) taxable, SUM(cgst) cgst, SUM(sgst) sgst, SUM(igst) igst, SUM(round_off) round_off, SUM(total) total
    FROM invoices WHERE status='active'${r.sql} GROUP BY 1 ORDER BY 1`, ...r.p);
};

const REPORTS = {
  daily_sales: { title: 'Daily Sales Report', needs: [], build: ({ from, to }) => {
    const rows = groupSales('date', from, to);
    return { columns: [{ key: 'period', label: 'Date', type: 'date', w: 1.1 }, ...salesCols], rows, totals: { period: 'TOTAL', ...salesTotals(rows) } };
  } },
  monthly_sales: { title: 'Monthly Sales Report', needs: [], build: ({ from, to }) => {
    const rows = groupSales('substr(date,1,7)', from, to);
    return { columns: [{ key: 'period', label: 'Month', w: 1.1 }, ...salesCols], rows, totals: { period: 'TOTAL', ...salesTotals(rows) } };
  } },
  yearly_sales: { title: 'Yearly Sales Report (Financial Year)', needs: [], build: ({ from, to }) => {
    const S = getSettings(); const sm = parseInt(S.fy_start_month) || 4;
    const r = rangeSql('date', from, to);
    const rows = q(`SELECT CASE WHEN CAST(substr(date,6,2) AS INTEGER)>=${sm} THEN CAST(substr(date,1,4) AS INTEGER) ELSE CAST(substr(date,1,4) AS INTEGER)-1 END AS sy,
      COUNT(*) invoices, SUM(subtotal) subtotal, SUM(discount) discount, SUM(taxable) taxable, SUM(cgst) cgst, SUM(sgst) sgst, SUM(igst) igst, SUM(round_off) round_off, SUM(total) total
      FROM invoices WHERE status='active'${r.sql} GROUP BY 1 ORDER BY 1`, ...r.p).map(x => ({ ...x, period: 'FY ' + x.sy + '-' + String(x.sy + 1).slice(2) }));
    return { columns: [{ key: 'period', label: 'Financial Year', w: 1.3 }, ...salesCols], rows, totals: { period: 'TOTAL', ...salesTotals(rows) } };
  } },
  gst_sales: { title: 'GST Sales Report (Invoice-wise)', needs: [], build: ({ from, to }) => {
    const r = rangeSql('date', from, to);
    const inv = q(`SELECT date, number ref, party_name, gstin, state_code, 'Invoice' kind, taxable, cgst, sgst, igst, total, status FROM invoices WHERE 1=1${r.sql} ORDER BY date, id`, ...r.p)
      .map(i => i.status === 'cancelled' ? { ...i, kind: 'Invoice (CANCELLED)', taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 } : i);
    const notes = q(`SELECT n.date, n.number ref, c.name party_name, c.gstin, c.state_code, CASE n.type WHEN 'credit' THEN 'Credit Note' ELSE 'Debit Note' END kind,
      CASE n.type WHEN 'credit' THEN -n.taxable ELSE n.taxable END taxable, CASE n.type WHEN 'credit' THEN -n.cgst ELSE n.cgst END cgst,
      CASE n.type WHEN 'credit' THEN -n.sgst ELSE n.sgst END sgst, CASE n.type WHEN 'credit' THEN -n.igst ELSE n.igst END igst,
      CASE n.type WHEN 'credit' THEN -n.amount ELSE n.amount END total FROM notes n JOIN customers c ON c.id=n.customer_id WHERE n.status='active'${rangeSql('n.date', from, to).sql}`, ...rangeSql('n.date', from, to).p);
    const rows = [...inv, ...notes].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
    return { columns: [{ key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'ref', label: 'Doc No.', w: 1.2 }, { key: 'kind', label: 'Type', w: 1 }, { key: 'party_name', label: 'Party', w: 2 }, { key: 'gstin', label: 'GSTIN', w: 1.6 },
      { key: 'state_code', label: 'State', w: 0.5 }, money('taxable', 'Taxable', 1), money('cgst', 'CGST', 0.8), money('sgst', 'SGST', 0.8), money('igst', 'IGST', 0.8), money('total', 'Total', 1)],
      rows, totals: { ref: 'TOTAL', taxable: sum(rows, 'taxable'), cgst: sum(rows, 'cgst'), sgst: sum(rows, 'sgst'), igst: sum(rows, 'igst'), total: sum(rows, 'total') } };
  } },
  purchase: { title: 'Purchase Report', needs: [], build: ({ from, to }) => {
    const r = rangeSql('p.date', from, to);
    const rows = q(`SELECT p.date, p.bill_no, s.name supplier, s.gstin, p.taxable, p.cgst, p.sgst, p.igst, p.total FROM purchases p JOIN suppliers s ON s.id=p.supplier_id
      WHERE p.status='active'${r.sql} ORDER BY p.date, p.id`, ...r.p);
    return { columns: [{ key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'bill_no', label: 'Bill No.', w: 1.1 }, { key: 'supplier', label: 'Supplier', w: 2 }, { key: 'gstin', label: 'GSTIN', w: 1.5 },
      money('taxable', 'Taxable', 1), money('cgst', 'CGST', 0.8), money('sgst', 'SGST', 0.8), money('igst', 'IGST', 0.8), money('total', 'Total', 1)],
      rows, totals: { bill_no: 'TOTAL', taxable: sum(rows, 'taxable'), cgst: sum(rows, 'cgst'), sgst: sum(rows, 'sgst'), igst: sum(rows, 'igst'), total: sum(rows, 'total') } };
  } },
  outstanding: { title: 'Customer Outstanding Report', noDates: true, needs: [], build: () => {
    const rows = C.allCustomerSummaries('c.active=1').filter(c => Math.abs(c.outstanding) > 0.004 || c.invoiced > 0)
      .map(c => ({ name: c.name, mobile: c.mobile, opening: num(c.opening_balance), invoiced: c.invoiced, debit: c.debit, credit: c.credit, outstanding: c.outstanding, due_date: c.due_date, overdue_days: c.overdue_days, pay_status: c.pay_status }));
    return { columns: [{ key: 'name', label: 'Customer', w: 2.2 }, { key: 'mobile', label: 'Mobile', w: 1 }, money('opening', 'Opening', 1), money('invoiced', 'Invoices', 1), money('debit', 'Debit', 1), money('credit', 'Credit (Paid)', 1),
      money('outstanding', 'Outstanding', 1.1), { key: 'due_date', label: 'Due Date', type: 'date', w: 0.9 }, { key: 'overdue_days', label: 'Overdue Days', type: 'num', w: 0.7 }, { key: 'pay_status', label: 'Status', w: 0.9 }],
      rows, totals: { name: 'TOTAL', opening: sum(rows, 'opening'), invoiced: sum(rows, 'invoiced'), debit: sum(rows, 'debit'), credit: sum(rows, 'credit'), outstanding: sum(rows, 'outstanding') } };
  } },
  overdue: { title: 'Overdue Invoices Report', noDates: true, needs: [], build: () => {
    const rows = C.invoicesWithBalance("status='active'").filter(i => i.overdue_days > 0)
      .map(i => ({ party: i.party_name, number: i.number, date: i.date, due_date: i.due_date, overdue_days: i.overdue_days, total: i.total, paid: round2(i.paid + i.credited), balance: i.balance }))
      .sort((a, b) => b.overdue_days - a.overdue_days);
    return { columns: [{ key: 'party', label: 'Customer', w: 2.2 }, { key: 'number', label: 'Invoice', w: 1.2 }, { key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'due_date', label: 'Due Date', type: 'date', w: 0.9 },
      { key: 'overdue_days', label: 'Days Overdue', type: 'num', w: 0.8 }, money('total', 'Invoice Amt', 1), money('paid', 'Paid', 1), money('balance', 'Balance', 1)],
      rows, totals: { party: 'TOTAL', total: sum(rows, 'total'), paid: sum(rows, 'paid'), balance: sum(rows, 'balance') } };
  } },
  customer_ledger: { title: 'Customer Ledger', needs: ['customer_id'], build: ({ from, to, customer_id }) => {
    const L = C.customerLedger(customer_id, from, to);
    if (!L) throw new Error('Customer not found');
    return ledgerSpec(L, L.customer.name);
  } },
  supplier_ledger: { title: 'Supplier Ledger', needs: ['supplier_id'], build: ({ from, to, supplier_id }) => {
    const L = C.supplierLedger(supplier_id, from, to);
    if (!L) throw new Error('Supplier not found');
    return ledgerSpec(L, L.supplier.name, true);
  } },
  collection: { title: 'Payment Collection Report', needs: [], build: ({ from, to }) => {
    const r = rangeSql('r.date', from, to);
    const rows = q(`SELECT r.date, r.number, c.name customer, r.mode, r.bank, COALESCE(NULLIF(r.txn_id,''),r.cheque_no) ref, r.remarks, r.amount FROM receipts r JOIN customers c ON c.id=r.customer_id
      WHERE r.status='active'${r.sql} ORDER BY r.date, r.id`, ...r.p);
    return { columns: [{ key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'number', label: 'Receipt', w: 1 }, { key: 'customer', label: 'Customer', w: 2.2 }, { key: 'mode', label: 'Mode', w: 0.9 }, { key: 'bank', label: 'Bank', w: 1.2 }, { key: 'ref', label: 'Txn / Cheque', w: 1.3 }, money('amount', 'Amount', 1)],
      rows, totals: { number: 'TOTAL', amount: sum(rows, 'amount') } };
  } },
  product_sales: { title: 'Product-wise Sales Report', needs: [], build: ({ from, to }) => {
    const r = rangeSql('i.date', from, to);
    const rows = q(`SELECT it.description, it.hsn, it.unit, SUM(it.qty) qty, SUM(it.taxable) taxable, SUM(it.gst_amt) gst, SUM(it.total) total, COUNT(DISTINCT i.id) invoices
      FROM invoice_items it JOIN invoices i ON i.id=it.invoice_id WHERE i.status='active'${r.sql} GROUP BY lower(it.description), it.hsn, it.unit ORDER BY total DESC`, ...r.p)
      .map(x => ({ ...x, avg_rate: x.qty ? round2(x.taxable / x.qty) : 0 }));
    return { columns: [{ key: 'description', label: 'Product', w: 2.5 }, { key: 'hsn', label: 'HSN', w: 0.8 }, { key: 'unit', label: 'Unit', w: 0.6 }, { key: 'invoices', label: 'Invoices', type: 'num', w: 0.7 }, { key: 'qty', label: 'Quantity', type: 'num', w: 1 },
      money('avg_rate', 'Avg Rate', 0.9), money('taxable', 'Taxable', 1), money('gst', 'GST', 0.9), money('total', 'Total', 1)],
      rows, totals: { description: 'TOTAL', taxable: sum(rows, 'taxable'), gst: sum(rows, 'gst'), total: sum(rows, 'total') } };
  } },
  challan: { title: 'Mill Challan Report', needs: [], build: ({ from, to }) => {
    const r = rangeSql('date', from, to);
    const rows = q(`SELECT number, date, party_name, item_name, lot_no, marka, transport, lr_no, total_taka, total_meters, status FROM challans WHERE 1=1${r.sql} ORDER BY date, id`, ...r.p);
    return { columns: [{ key: 'number', label: 'Challan', w: 1 }, { key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'party_name', label: 'Party / Mill', w: 2 }, { key: 'item_name', label: 'Item', w: 1.3 }, { key: 'lot_no', label: 'Lot', w: 0.7 },
      { key: 'marka', label: 'Marka', w: 0.8 }, { key: 'transport', label: 'Transport', w: 1 }, { key: 'lr_no', label: 'L.R. No.', w: 0.8 }, { key: 'total_taka', label: 'Taka', type: 'num', w: 0.6 }, { key: 'total_meters', label: 'Meters', type: 'num', w: 0.8 }, { key: 'status', label: 'Status', w: 0.8 }],
      rows, totals: { number: 'TOTAL', total_taka: rows.reduce((s, r) => s + r.total_taka, 0), total_meters: sum(rows, 'total_meters') } };
  } },
  taka_meter: { title: 'Taka and Meter Report (Party-wise)', needs: [], build: ({ from, to }) => {
    const r = rangeSql('date', from, to);
    const rows = q(`SELECT party_name, COUNT(*) challans, SUM(total_taka) total_taka, SUM(total_meters) total_meters,
      SUM(CASE WHEN status='Completed' THEN total_meters ELSE 0 END) completed_meters, SUM(CASE WHEN status<>'Completed' THEN total_meters ELSE 0 END) pending_meters
      FROM challans WHERE 1=1${r.sql} GROUP BY lower(party_name) ORDER BY party_name`, ...r.p);
    return { columns: [{ key: 'party_name', label: 'Party / Mill', w: 2.5 }, { key: 'challans', label: 'Challans', type: 'num', w: 0.8 }, { key: 'total_taka', label: 'Total Taka', type: 'num', w: 0.9 }, { key: 'total_meters', label: 'Total Meters', type: 'num', w: 1 },
      { key: 'completed_meters', label: 'Completed Mtrs', type: 'num', w: 1 }, { key: 'pending_meters', label: 'Open Mtrs', type: 'num', w: 1 }],
      rows, totals: { party_name: 'TOTAL', challans: rows.reduce((s, r) => s + r.challans, 0), total_taka: rows.reduce((s, r) => s + r.total_taka, 0), total_meters: sum(rows, 'total_meters'), completed_meters: sum(rows, 'completed_meters'), pending_meters: sum(rows, 'pending_meters') } };
  } },
  profit_loss: { title: 'Profit & Loss (Trading) Report', needs: [], build: ({ from, to }) => {
    const ri = rangeSql('date', from, to);
    const s = q1(`SELECT COALESCE(SUM(taxable),0) taxable, COALESCE(SUM(cgst+sgst+igst),0) gst FROM invoices WHERE status='active'${ri.sql}`, ...ri.p);
    const p = q1(`SELECT COALESCE(SUM(taxable),0) taxable, COALESCE(SUM(cgst+sgst+igst),0) gst FROM purchases WHERE status='active'${ri.sql}`, ...ri.p);
    const cn = q1(`SELECT COALESCE(SUM(taxable),0) taxable, COALESCE(SUM(cgst+sgst+igst),0) gst FROM notes WHERE status='active' AND type='credit'${ri.sql}`, ...ri.p);
    const dn = q1(`SELECT COALESCE(SUM(taxable),0) taxable, COALESCE(SUM(cgst+sgst+igst),0) gst FROM notes WHERE status='active' AND type='debit'${ri.sql}`, ...ri.p);
    const net = round2(s.taxable - cn.taxable + dn.taxable), gp = round2(net - p.taxable);
    const rows = [
      { item: 'Sales (taxable value)', amount: round2(s.taxable) }, { item: 'Less: Credit Notes (taxable)', amount: -round2(cn.taxable) }, { item: 'Add: Debit Notes (taxable)', amount: round2(dn.taxable) },
      { item: 'NET SALES', amount: net }, { item: 'Less: Purchases (taxable value)', amount: -round2(p.taxable) }, { item: 'GROSS PROFIT / (LOSS)', amount: gp },
      { item: 'GST collected on sales (net of notes)', amount: round2(s.gst - cn.gst + dn.gst) }, { item: 'GST paid on purchases (input credit)', amount: round2(p.gst) },
      { item: 'NET GST PAYABLE / (CREDIT)', amount: round2(s.gst - cn.gst + dn.gst - p.gst) }];
    return { columns: [{ key: 'item', label: 'Particulars', w: 3 }, money('amount', 'Amount (Rs.)', 1.2)], rows,
      note: 'Based on sales and purchase bills entered in this software. Other expenses and opening/closing stock valuation are not included.' };
  } }
};

function ledgerSpec(L, name, supplier) {
  const rows = [{ date: null, desc: 'Opening Balance', ref: '', debit: null, credit: null, balance: L.opening },
    ...L.rows.map(r => ({ date: r.date, desc: r.desc, ref: r.ref, debit: r.debit || null, credit: r.credit || null, balance: r.balance }))];
  return { subtitleExtra: name, columns: [{ key: 'date', label: 'Date', type: 'date', w: 0.9 }, { key: 'desc', label: 'Description', w: 3 }, { key: 'ref', label: supplier ? 'Bill / Ref' : 'Invoice / Doc No.', w: 1.3 },
    money('debit', 'Debit', 1), money('credit', 'Credit', 1), money('balance', 'Balance', 1.1)],
    rows, totals: { desc: 'CLOSING OUTSTANDING', debit: L.total_debit, credit: L.total_credit, balance: L.closing } };
}

function runReport(key, params) {
  const def = REPORTS[key];
  if (!def) return null;
  for (const n of def.needs) if (!params[n]) throw Object.assign(new Error('Please select ' + n.replace('_id', '')), { status: 400 });
  const spec = def.build(params);
  return { key, title: def.title + (spec.subtitleExtra ? ' - ' + spec.subtitleExtra : ''), subtitle: def.noDates ? 'As on ' + fmtDate(todayStr()) : periodText(params.from, params.to), ...spec };
}
const reportList = () => Object.entries(REPORTS).map(([key, d]) => ({ key, title: d.title, needs: d.needs, noDates: !!d.noDates }));

module.exports = { runReport, reportList, ledgerSpec };
