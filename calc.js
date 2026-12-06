const { q, q1, run, tx } = require('./db');
const { round2, num, todayStr, daysBetween } = require('./util');

// ---- GST / invoice maths (server is the single source of truth) ----
function supplyType(taxMode, custStateCode, companyStateCode) {
  if (taxMode === 'export_lut') return 'export';
  if (custStateCode && String(custStateCode) !== String(companyStateCode)) return 'inter';
  return 'intra';
}
function computeDoc(items, { taxMode, partyStateCode, companyStateCode }) {
  const supply = supplyType(taxMode, partyStateCode, companyStateCode);
  let subtotal = 0, discount = 0, taxable = 0, tax = 0;
  const out = items.map((it, i) => {
    const qty = num(it.qty), rate = num(it.rate), dp = Math.min(100, Math.max(0, num(it.disc_pct)));
    const gross = round2(qty * rate);
    const disc = round2(gross * dp / 100);
    const tv = round2(gross - disc);
    const gp = supply === 'export' ? 0 : num(it.gst_pct);
    const ga = round2(tv * gp / 100);
    subtotal += gross; discount += disc; taxable += tv; tax += ga;
    return {
      sno: i + 1, product_id: it.product_id || null, description: String(it.description || '').trim(), hsn: it.hsn || '',
      qty, unit: it.unit || '', rate, disc_pct: dp, gross, taxable: tv, gst_pct: gp, gst_amt: ga, total: round2(tv + ga)
    };
  });
  subtotal = round2(subtotal); discount = round2(discount); taxable = round2(taxable); tax = round2(tax);
  let cgst = 0, sgst = 0, igst = 0;
  if (supply === 'intra') { cgst = round2(tax / 2); sgst = round2(tax - cgst); } else igst = tax;
  const grand = round2(taxable + tax);
  const total = Math.round(grand);
  return { items: out, supply_type: supply, subtotal, discount, taxable, cgst, sgst, igst, round_off: round2(total - grand), total };
}

// ---- Auto allocation of unallocated receipts to active unpaid invoices ----
function autoAllocate(customerId = null) {
  tx(() => {
    // 1. Clean up invalid allocation records
    run("DELETE FROM receipt_alloc WHERE invoice_id NOT IN (SELECT id FROM invoices WHERE status='active')");
    run("DELETE FROM receipt_alloc WHERE receipt_id NOT IN (SELECT id FROM receipts WHERE status='active')");

    const custs = customerId
      ? [{ id: +customerId }]
      : q("SELECT id FROM customers WHERE active=1 UNION SELECT DISTINCT customer_id FROM receipts WHERE status='active' UNION SELECT DISTINCT customer_id FROM invoices WHERE status='active'");

    for (const c of custs) {
      if (!c.id) continue;

      // Reset allocations for this customer to ensure clean, consistent state
      run("DELETE FROM receipt_alloc WHERE receipt_id IN (SELECT id FROM receipts WHERE customer_id=? AND status='active')", c.id);

      const activeReceipts = q("SELECT id, amount FROM receipts WHERE customer_id=? AND status='active' ORDER BY date ASC, id ASC", c.id);
      if (activeReceipts.length === 0) continue;

      const activeInvoices = q("SELECT id, total FROM invoices WHERE customer_id=? AND status='active' ORDER BY date ASC, id ASC", c.id);
      if (activeInvoices.length === 0) continue;

      // Track remaining balance needed for each invoice
      const invBal = {};
      for (const inv of activeInvoices) {
        const credited = q1("SELECT COALESCE(SUM(amount), 0) AS total FROM notes WHERE invoice_id=? AND status='active' AND type='credit'", inv.id).total;
        invBal[inv.id] = {
          total: inv.total,
          credited: credited,
          rem: round2(inv.total - credited)
        };
      }

      let invIdx = 0;
      for (const r of activeReceipts) {
        let rRem = r.amount;

        while (rRem > 0.004 && invIdx < activeInvoices.length) {
          const inv = activeInvoices[invIdx];
          const ib = invBal[inv.id];

          if (ib.rem <= 0.004) {
            invIdx++;
            continue;
          }

          const alloc = round2(Math.min(rRem, ib.rem));
          run("INSERT INTO receipt_alloc(receipt_id, invoice_id, amount) VALUES(?,?,?)", r.id, inv.id, alloc);

          ib.rem = round2(ib.rem - alloc);
          rRem = round2(rRem - alloc);

          if (ib.rem <= 0.004) {
            invIdx++;
          }
        }
      }
    }
  });
}

// ---- Invoice balances ----
const INV_BAL_SQL = `
SELECT i.*,
 COALESCE((SELECT SUM(a.amount) FROM receipt_alloc a JOIN receipts r ON r.id=a.receipt_id
           WHERE a.invoice_id=i.id AND r.status='active'),0) AS paid,
 COALESCE((SELECT SUM(n.amount) FROM notes n WHERE n.invoice_id=i.id AND n.status='active' AND n.type='credit'),0) AS credited
FROM invoices i`;
function decorateInvoice(i, today = todayStr()) {
  i.balance = round2(i.total - i.paid - i.credited);
  if (i.status === 'cancelled') { i.pay_status = 'Cancelled'; i.balance = 0; i.overdue_days = 0; return i; }
  const od = i.due_date ? daysBetween(i.due_date, today) : 0;
  i.overdue_days = i.balance > 0.004 && od > 0 ? od : 0;
  if (i.balance <= 0.004) i.pay_status = 'Paid';
  else if (i.overdue_days > 0) i.pay_status = 'Overdue';
  else if (i.paid + i.credited > 0.004) i.pay_status = 'Partially Paid';
  else i.pay_status = 'Unpaid';
  return i;
}
const invoicesWithBalance = (where = '1=1', ...params) => {
  autoAllocate();
  return q(`SELECT * FROM (${INV_BAL_SQL}) i WHERE ${where} ORDER BY date, id`, ...params).map(i => decorateInvoice(i));
};

// ---- Customer summaries ----
const CUST_SUM_SQL = `
SELECT c.*,
 COALESCE((SELECT SUM(taxable) FROM invoices WHERE customer_id=c.id AND status='active'),0) AS sales,
 COALESCE((SELECT SUM(total) FROM invoices WHERE customer_id=c.id AND status='active'),0) AS invoiced,
 COALESCE((SELECT SUM(amount) FROM notes WHERE customer_id=c.id AND status='active' AND type='debit'),0) AS debit_notes,
 COALESCE((SELECT SUM(amount) FROM notes WHERE customer_id=c.id AND status='active' AND type='credit'),0) AS credit_notes,
 COALESCE((SELECT SUM(amount) FROM receipts WHERE customer_id=c.id AND status='active'),0) AS received
FROM customers c`;
function decorateCustomer(c, openInvoices) {
  const ob = num(c.opening_balance);
  c.debit = round2(Math.max(ob, 0) + c.invoiced + c.debit_notes);
  c.credit = round2(Math.max(-ob, 0) + c.credit_notes + c.received);
  c.outstanding = round2(c.debit - c.credit);
  const unpaid = (openInvoices || []).filter(i => i.balance > 0.004);
  const first = unpaid.filter(i => i.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  c.due_date = first ? first.due_date : null;
  c.overdue_days = first ? Math.max(0, daysBetween(first.due_date, todayStr())) : 0;
  c.overdue_amount = round2(Math.min(c.outstanding > 0 ? c.outstanding : 0, unpaid.filter(i => i.overdue_days > 0).reduce((s, i) => s + i.balance, 0)));
  if (c.outstanding <= 0.004) c.pay_status = 'Paid';
  else if (c.overdue_days > 0) c.pay_status = 'Overdue';
  else if (c.received + c.credit_notes > 0.004) c.pay_status = 'Partially Paid';
  else c.pay_status = 'Unpaid';
  return c;
}
function customerSummary(id) {
  const c = q1(CUST_SUM_SQL + ' WHERE c.id=?', id);
  if (!c) return null;
  return decorateCustomer(c, invoicesWithBalance('customer_id=? AND status=\'active\'', id));
}
function allCustomerSummaries(where = '1=1', ...params) {
  const open = invoicesWithBalance("status='active'");
  const by = {};
  for (const i of open) (by[i.customer_id] ||= []).push(i);
  return q(CUST_SUM_SQL + ` WHERE ${where} ORDER BY c.name COLLATE NOCASE`, ...params).map(c => decorateCustomer(c, by[c.id]));
}

// ---- Ledgers ----
const ORDER = { opening: 0, invoice: 1, debit: 2, receipt: 3, credit: 4 };
function buildLedger(opening, entries, from, to) {
  entries.sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.id - b.id);
  let bal = opening;
  const rows = [];
  if (from) {
    for (const e of entries.filter(e => e.date < from)) bal += e.debit - e.credit;
  }
  const openingForPeriod = round2(bal);
  let td = 0, tc = 0;
  for (const e of entries) {
    if (from && e.date < from) continue;
    if (to && e.date > to) continue;
    bal += e.debit - e.credit; td += e.debit; tc += e.credit;
    rows.push({ ...e, balance: round2(bal) });
  }
  return { opening: openingForPeriod, rows, total_debit: round2(td), total_credit: round2(tc), closing: round2(bal) };
}
function customerLedger(customerId, from, to) {
  const c = q1('SELECT * FROM customers WHERE id=?', customerId);
  if (!c) return null;
  const e = [];
  for (const i of q('SELECT id,number,date,total,status,cancel_reason FROM invoices WHERE customer_id=?', customerId)) {
    e.push({ kind: 'invoice', id: i.id, date: i.date, ref: i.number,
      desc: i.status === 'cancelled' ? 'Tax Invoice (CANCELLED)' : 'Tax Invoice', debit: i.status === 'cancelled' ? 0 : i.total, credit: 0, cancelled: i.status === 'cancelled' });
  }
  for (const r of q("SELECT id,number,date,amount,mode,txn_id,cheque_no FROM receipts WHERE customer_id=? AND status='active'", customerId)) {
    e.push({ kind: 'receipt', id: r.id, date: r.date, ref: r.number, desc: 'Payment received (' + (r.mode || '') + (r.txn_id ? ' ' + r.txn_id : r.cheque_no ? ' ' + r.cheque_no : '') + ')', debit: 0, credit: r.amount });
  }
  for (const n of q("SELECT id,number,date,amount,type,reason FROM notes WHERE customer_id=? AND status='active'", customerId)) {
    e.push({ kind: n.type === 'credit' ? 'credit' : 'debit', id: n.id, date: n.date, ref: n.number,
      desc: (n.type === 'credit' ? 'Credit Note' : 'Debit Note') + (n.reason ? ' - ' + n.reason : ''),
      debit: n.type === 'debit' ? n.amount : 0, credit: n.type === 'credit' ? n.amount : 0 });
  }
  const L = buildLedger(num(c.opening_balance), e, from, to);
  return { customer: c, ...L };
}
function supplierOutstandingSql() {
  return `SELECT s.*,
   COALESCE((SELECT SUM(total) FROM purchases WHERE supplier_id=s.id AND status='active'),0) AS billed,
   COALESCE((SELECT SUM(amount) FROM purchase_payments WHERE supplier_id=s.id AND status='active'),0) AS paid
   FROM suppliers s`;
}
function allSupplierSummaries(where = '1=1', ...params) {
  return q(supplierOutstandingSql() + ` WHERE ${where} ORDER BY s.name COLLATE NOCASE`, ...params)
    .map(s => ({ ...s, outstanding: round2(num(s.opening_balance) + s.billed - s.paid) }));
}
function supplierLedger(id, from, to) {
  const s = q1('SELECT * FROM suppliers WHERE id=?', id);
  if (!s) return null;
  const e = [];
  for (const p of q("SELECT id,bill_no,date,total FROM purchases WHERE supplier_id=? AND status='active'", id))
    e.push({ kind: 'invoice', id: p.id, date: p.date, ref: p.bill_no, desc: 'Purchase Bill', debit: 0, credit: p.total });
  for (const p of q("SELECT id,date,amount,mode,reference FROM purchase_payments WHERE supplier_id=? AND status='active'", id))
    e.push({ kind: 'receipt', id: p.id, date: p.date, ref: p.reference || '', desc: 'Payment made (' + (p.mode || '') + ')', debit: p.amount, credit: 0 });
  // For suppliers, a positive balance means we owe them: flip sign convention (credit increases balance)
  e.sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.id - b.id);
  let bal = num(s.opening_balance);
  if (from) for (const x of e.filter(x => x.date < from)) bal += x.credit - x.debit;
  const opening = round2(bal); let td = 0, tc = 0; const rows = [];
  for (const x of e) {
    if (from && x.date < from) continue; if (to && x.date > to) continue;
    bal += x.credit - x.debit; td += x.debit; tc += x.credit; rows.push({ ...x, balance: round2(bal) });
  }
  return { supplier: s, opening, rows, total_debit: round2(td), total_credit: round2(tc), closing: round2(bal) };
}

function nextSeq(table, column = 'seq', where = '1=1', ...params) {
  const r = q1(`SELECT COALESCE(MAX(${column}),0)+1 n FROM ${table} WHERE ${where}`, ...params);
  return r.n;
}

module.exports = { computeDoc, supplyType, invoicesWithBalance, decorateInvoice, customerSummary, allCustomerSummaries,
  customerLedger, supplierLedger, allSupplierSummaries, nextSeq, INV_BAL_SQL, autoAllocate };
