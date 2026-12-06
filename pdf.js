const PDFDocument = require('pdfkit');
const path = require('path');
const { fmtDate, inr, amountInWords } = require('./util');

const GOLD = '#C9A227', INK = '#1a1a1a', GREY = '#666666', LINE = '#444444', LIGHT = '#EEF1F7';
const PW = 595.28, PH = 841.89, M = 28, CW = PW - 2 * M;

function newDoc(opts = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: M, autoFirstPage: false, bufferPages: true, layout: opts.landscape ? 'landscape' : 'portrait',
    info: { Title: opts.title || 'Document', Author: opts.author || 'MAA KRUPA CREATION' } });
  doc.registerFont('R', path.join(__dirname, 'fonts', 'DejaVuSans.ttf'));
  doc.registerFont('B', path.join(__dirname, 'fonts', 'DejaVuSans-Bold.ttf'));
  doc.font('R');
  return doc;
}
function dataImage(s) {
  if (!s || !s.startsWith('data:image/')) return null;
  try { return Buffer.from(s.split(',')[1], 'base64'); } catch (e) { return null; }
}
function company(S, kind) { // per-document contact overrides
  return {
    name: S.company_name, tagline: S.tagline, gstin: S.gstin, pan: S.pan, state: S.state, state_code: S.state_code,
    address: S[kind + '_address'] || S.address, phone: S[kind + '_phone'] || S.phone, email: S[kind + '_email'] || S.email
  };
}
// text helpers -------------------------------------------------------------
function T(doc, s, x, y, w, o = {}) {
  doc.font(o.bold ? 'B' : 'R').fontSize(o.size || 8).fillColor(o.color || INK);
  doc.text(String(s ?? ''), x, y, { width: w, align: o.align || 'left', height: o.h || (o.size || 8) + 3, ellipsis: true });
}
function H(doc, s, w, o = {}) { doc.font(o.bold ? 'B' : 'R').fontSize(o.size || 8); return doc.heightOfString(String(s ?? ''), { width: w }); }
function P(doc, s, x, y, w, o = {}) { // wrapped paragraph, returns bottom y
  doc.font(o.bold ? 'B' : 'R').fontSize(o.size || 8).fillColor(o.color || INK);
  const h = doc.heightOfString(String(s ?? ''), { width: w });
  doc.text(String(s ?? ''), x, y, { width: w, align: o.align || 'left' });
  return y + h;
}
function rect(doc, x, y, w, h, o = {}) {
  doc.lineWidth(o.lw || 0.7).strokeColor(o.color || LINE);
  if (o.fill) doc.rect(x, y, w, h).fillAndStroke(o.fill, o.color || LINE); else doc.rect(x, y, w, h).stroke();
}
function hl(doc, x1, x2, y, o = {}) { doc.lineWidth(o.lw || 0.7).strokeColor(o.color || LINE).moveTo(x1, y).lineTo(x2, y).stroke(); }
function vl(doc, x, y1, y2, o = {}) { doc.lineWidth(o.lw || 0.7).strokeColor(o.color || LINE).moveTo(x, y1).lineTo(x, y2).stroke(); }

function letterhead(doc, C, S, accent, y0, title, rightNote) {
  let y = y0;
  const logo = dataImage(S.logo);
  let tx = M + 6;
  if (logo) { try { doc.image(logo, M + 6, y + 6, { fit: [56, 56] }); tx = M + 70; } catch (e) {} }
  const w = CW - (tx - M) - 8;
  T(doc, C.name, tx, y + 7, w, { bold: true, size: 17, color: accent, h: 22 });
  let yy = y + 29;
  if (C.tagline) { T(doc, C.tagline, tx, yy, w, { size: 8, color: GREY }); yy += 11; }
  yy = P(doc, C.address, tx, yy, w, { size: 8 });
  const contact = [C.phone && 'Phone: ' + C.phone, C.email && 'Email: ' + C.email].filter(Boolean).join('    ');
  if (contact) yy = P(doc, contact, tx, yy + 1, w, { size: 8 });
  yy = P(doc, 'GSTIN: ' + (C.gstin || '') + (C.pan ? '     PAN: ' + C.pan : ''), tx, yy + 1, w, { bold: true, size: 8.5 });
  const h = Math.max(yy - y + 6, 66);
  rect(doc, M, y, CW, h);
  hl(doc, M, M + CW, y + h, { lw: 1.6, color: GOLD });
  return y + h;
}

// ============================ TAX INVOICE ================================
function drawInvoice(doc, inv, items, S, copyLabel) {
  const accent = S.invoice_accent || '#0B1F4B';
  const C = company(S, 'invoice');
  doc.addPage();
  let y = M;
  // title bar
  rect(doc, M, y, CW, 20, { fill: accent, color: accent });
  T(doc, S.invoice_title || 'TAX INVOICE', M, y + 5, CW, { bold: true, size: 11, color: '#fff', align: 'center' });
  T(doc, copyLabel, M, y + 6, CW - 8, { size: 7.5, color: '#fff', align: 'right' });
  y += 20;
  y = letterhead(doc, C, S, accent, y);
  // info grid
  const half = CW / 2;
  const L = [['Invoice No.', inv.number], ['Invoice Date', fmtDate(inv.date)], ['Due Date', fmtDate(inv.due_date)], ['Challan No.', inv.challan_no], ['Broker / Agent', inv.broker]];
  const R = [['E-Way Bill No.', inv.eway_no], ['Transporter', inv.transporter], ['Transporter ID', inv.transporter_id], ['Vehicle No.', inv.vehicle_no],
    ['Place of Supply', (inv.state || '') + (inv.state_code ? ' (' + inv.state_code + ')' : '')]];
  const rh = 13, gh = rh * 5 + 6;
  rect(doc, M, y, CW, gh); vl(doc, M + half, y, y + gh);
  L.forEach((r, i) => { T(doc, r[0], M + 6, y + 4 + i * rh, 80, { color: GREY }); T(doc, ': ' + (r[1] || ''), M + 88, y + 4 + i * rh, half - 94, { bold: i < 2 }); });
  R.forEach((r, i) => { T(doc, r[0], M + half + 6, y + 4 + i * rh, 80, { color: GREY }); T(doc, ': ' + (r[1] || ''), M + half + 88, y + 4 + i * rh, half - 94); });
  y += gh;
  // parties
  const pbox = (title, name, addr, extra, x) => {
    let yy = y + 4;
    T(doc, title, x + 6, yy, half - 12, { bold: true, size: 7.5, color: accent }); yy += 11;
    T(doc, name, x + 6, yy, half - 12, { bold: true, size: 9.5, h: 13 }); yy += 14;
    yy = P(doc, addr, x + 6, yy, half - 12, { size: 8 });
    return P(doc, extra, x + 6, yy + 1, half - 12, { size: 8, bold: true });
  };
  const ex = 'GSTIN: ' + (inv.gstin || 'Unregistered') + '\nState: ' + (inv.state || '') + (inv.state_code ? '   Code: ' + inv.state_code : '');
  const b1 = pbox('BILL TO (BUYER)', inv.party_name, inv.billing_address, ex, M);
  const b2 = pbox('SHIP TO (CONSIGNEE)', inv.party_name, inv.shipping_address || inv.billing_address, ex, M + half);
  const ph = Math.max(b1, b2) - y + 5;
  rect(doc, M, y, CW, ph); vl(doc, M + half, y, y + ph);
  y += ph;

  // items table
  const cols = [['Sr', 22, 'c'], ['Description of Goods', 121, 'l'], ['HSN/SAC', 44, 'c'], ['Qty', 42, 'r'], ['Unit', 34, 'c'], ['Rate', 48, 'r'],
    ['Disc%', 30, 'r'], ['Taxable', 58, 'r'], ['GST%', 30, 'r'], ['GST Amt', 48, 'r'], ['Total', 62, 'r']];
  const xs = []; let ax = M; cols.forEach(c => { xs.push(ax); ax += c[1]; });
  const header = (yy) => {
    rect(doc, M, yy, CW, 18, { fill: accent, color: accent });
    cols.forEach((c, i) => T(doc, c[0], xs[i] + 2, yy + 5, c[1] - 4, { bold: true, size: 7, color: '#fff', align: c[2] === 'l' ? 'left' : c[2] === 'r' ? 'right' : 'center' }));
    return yy + 18;
  };
  const FOOT = 215; // space reserved for totals/bank/sign on the last page
  let top = y; y = header(y);
  let bodyTop = y;
  const closeBody = (bottom) => { xs.forEach((x, i) => { if (i > 0) vl(doc, x, bodyTop, bottom); }); vl(doc, M, bodyTop, bottom); vl(doc, M + CW, bodyTop, bottom); hl(doc, M, M + CW, bottom); };
  const qf = n => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  for (const it of items) {
    const dh = H(doc, it.description, cols[1][1] - 4, { size: 7.5 });
    const rowH = Math.max(dh, 10) + 5;
    if (y + rowH > PH - M - 40) { closeBody(y); doc.addPage(); y = M; T(doc, (C.name || '') + '  -  Invoice ' + inv.number + ' (continued)', M, y, CW, { bold: true, size: 9, color: accent }); y += 14; bodyTop = y = header(y); }
    const vals = [it.sno, it.description, it.hsn, qf(it.qty), it.unit, inr(it.rate), it.disc_pct ? it.disc_pct : '', inr(it.taxable), it.gst_pct, inr(it.gst_amt), inr(it.total)];
    cols.forEach((c, i) => {
      if (i === 1) P(doc, vals[i], xs[i] + 2, y + 2.5, c[1] - 4, { size: 7.5 });
      else T(doc, vals[i], xs[i] + 2, y + 3, c[1] - 4, { size: 7.5, align: c[2] === 'r' ? 'right' : c[2] === 'c' ? 'center' : 'left' });
    });
    y += rowH;
  }
  // make sure totals fit on this page
  if (y + FOOT > PH - M) { closeBody(y); doc.addPage(); y = M; T(doc, (C.name || '') + '  -  Invoice ' + inv.number + ' (continued)', M, y, CW, { bold: true, size: 9, color: accent }); y += 14; bodyTop = y; }
  const minBottom = Math.min(PH - M - FOOT, bodyTop + 150);
  const bodyBottom = Math.max(y, minBottom);
  closeBody(bodyBottom);
  y = bodyBottom;
  // totals row
  const totQty = items.reduce((s, i) => s + i.qty, 0);
  rect(doc, M, y, CW, 14, { fill: LIGHT });
  T(doc, 'Total', xs[1] + 2, y + 4, 100, { bold: true, size: 8 });
  T(doc, qf(totQty), xs[3] + 2, y + 4, cols[3][1] - 4, { bold: true, size: 8, align: 'right' });
  T(doc, inr(inv.taxable), xs[7] + 2, y + 4, cols[7][1] - 4, { bold: true, size: 8, align: 'right' });
  T(doc, inr(inv.cgst + inv.sgst + inv.igst), xs[9] + 2, y + 4, cols[9][1] - 4, { bold: true, size: 8, align: 'right' });
  T(doc, inr(inv.taxable + inv.cgst + inv.sgst + inv.igst), xs[10] + 2, y + 4, cols[10][1] - 4, { bold: true, size: 8, align: 'right' });
  y += 14;
  // summary: left = words & bank, right = amounts
  const rw = 190, lw = CW - rw;
  const sumRows = [['Subtotal', inv.subtotal], ['Discount', -inv.discount], ['Taxable Value', inv.taxable]];
  if (inv.supply_type === 'intra') {
    const rate = items.length && items.every(i => i.gst_pct === items[0].gst_pct) ? items[0].gst_pct / 2 : null;
    sumRows.push(['CGST' + (rate !== null ? ' @ ' + rate + '%' : ''), inv.cgst], ['SGST' + (rate !== null ? ' @ ' + rate + '%' : ''), inv.sgst]);
  } else if (inv.supply_type === 'inter') {
    const rate = items.length && items.every(i => i.gst_pct === items[0].gst_pct) ? items[0].gst_pct : null;
    sumRows.push(['IGST' + (rate !== null ? ' @ ' + rate + '%' : ''), inv.igst]);
  } else sumRows.push(['IGST (Export under LUT)', 0]);
  sumRows.push(['Round Off', inv.round_off]);
  const bankRows = (S.show_bank_on_invoice === '1' && (S.bank_name || S.bank_account)) ? [['Bank', S.bank_name], ['A/c Name', S.bank_holder || S.company_name], ['A/c No.', S.bank_account], ['IFSC', S.bank_ifsc], ['Branch', S.bank_branch]].filter(r => r[1]) : [];
  const leftH = 14 + H(doc, inv.amount_words, lw - 12, { bold: true, size: 8.5 }) + (bankRows.length ? 15 + bankRows.length * 10 : 0) + 4;
  const sh = Math.max(sumRows.length * 13 + 22, leftH);
  const sy = y;
  rect(doc, M, y, CW, sh); vl(doc, M + lw, y, y + sh);
  sumRows.forEach((r, i) => { T(doc, r[0], M + lw + 6, y + 4 + i * 13, 100, { size: 8 }); T(doc, inr(r[1]), M + lw + 80, y + 4 + i * 13, rw - 86, { size: 8, align: 'right' }); });
  const gy = y + sh - 20;
  rect(doc, M + lw, gy, rw, 20, { fill: accent, color: accent });
  T(doc, 'GRAND TOTAL', M + lw + 6, gy + 6, 80, { bold: true, size: 8.5, color: '#fff' });
  T(doc, '₹ ' + inr(inv.total), M + lw + 70, gy + 5, rw - 76, { bold: true, size: 10, color: '#fff', align: 'right' });
  let ly = y + 4;
  T(doc, 'Amount in Words', M + 6, ly, lw - 12, { size: 7, color: GREY }); ly += 9;
  ly = P(doc, inv.amount_words, M + 6, ly, lw - 12, { bold: true, size: 8.5 });
  if (bankRows.length) {
    ly += 6; T(doc, 'Bank Details', M + 6, ly, lw - 12, { size: 7, color: GREY }); ly += 9;
    bankRows.forEach(r => { T(doc, r[0], M + 6, ly, 45, { size: 7.5, color: GREY }); T(doc, ': ' + r[1], M + 50, ly, lw - 60, { size: 7.5, bold: true }); ly += 10; });
  }
  y += sh;
  // terms + signature
  const tbH = 92;
  rect(doc, M, y, CW, tbH); vl(doc, M + lw, y, y + tbH);
  T(doc, 'Terms & Conditions', M + 6, y + 4, lw - 12, { bold: true, size: 7.5, color: accent });
  let ty = P(doc, S.invoice_terms || '', M + 6, y + 15, lw - 12, { size: 7 });
  if (S.invoice_declaration) P(doc, S.invoice_declaration, M + 6, Math.min(ty + 3, y + tbH - 22), lw - 12, { size: 6.5, color: GREY });
  T(doc, 'For ' + C.name, M + lw + 4, y + 5, rw - 8, { bold: true, size: 8.5, align: 'center', color: accent });
  const sig = dataImage(S.signature);
  if (sig) { try { doc.image(sig, M + lw + (rw - 90) / 2, y + 18, { fit: [90, 40] }); } catch (e) {} }
  hl(doc, M + lw + 15, M + CW - 15, y + tbH - 16, { lw: 0.5 });
  T(doc, 'Authorised Signatory', M + lw + 4, y + tbH - 13, rw - 8, { size: 7.5, align: 'center' });
  y += tbH;
  if (inv.status === 'cancelled') {
    doc.save(); doc.rotate(-30, { origin: [PW / 2, PH / 2] }); doc.font('B').fontSize(80).fillColor('#cc0000').opacity(0.18);
    doc.text('CANCELLED', 40, PH / 2 - 40, { width: PW - 80, align: 'center', lineBreak: false }); doc.restore(); doc.opacity(1);
  }
  T(doc, 'This is a computer generated invoice.', M, Math.min(y + 4, PH - M - 8), CW, { size: 6.5, color: GREY, align: 'center' });
}
function invoicePdf(inv, items, S, copy) {
  const doc = newDoc({ title: 'Invoice ' + inv.number });
  const labels = (S.invoice_copies || 'Original for Recipient,Duplicate for Supplier,Triplicate for Transporter').split(',').map(s => s.trim());
  const pick = { original: [0], duplicate: [1], transporter: [2], all: [0, 1, 2] }[copy] || [0];
  for (const i of pick) drawInvoice(doc, inv, items, S, (labels[i] || ['Original', 'Duplicate', 'Transporter'][i]).toUpperCase());
  doc.end(); return doc;
}

// ============================ MILL CHALLAN ================================
function challanPdf(ch, taka, S) {
  const doc = newDoc({ title: 'Challan ' + ch.number });
  const accent = S.challan_accent || '#0B1F4B';
  const C = company(S, 'challan');
  const cols = Math.min(5, Math.max(2, parseInt(S.challan_columns) || 3));
  const bw = CW / cols;
  const rowH = 15;
  let remaining = taka.slice();
  const drawHead = (first) => {
    doc.addPage(); let y = M;
    rect(doc, M, y, CW, 20, { fill: accent, color: accent });
    T(doc, S.challan_title || 'MILL SEND CHALLAN', M, y + 5, CW, { bold: true, size: 11, color: '#fff', align: 'center' });
    y += 20;
    y = letterhead(doc, C, S, accent, y);
    const half = CW / 2;
    const Lr = [['Challan No.', ch.number], ['Date', fmtDate(ch.date)], ['Party / Mill', ch.party_name], ['Address', ch.address], ['GSTIN', ch.gstin], ['Agent', ch.agent]];
    const Rr = [['Item Name', ch.item_name], ['Master Name', ch.master_name], ['Program', ch.program], ['Lot No.', ch.lot_no], ['Marka', ch.marka], ['Transport', ch.transport], ['L.R. No.', ch.lr_no], ['Batch No.', ch.batch_no]];
    if (first) {
      let yl = y + 5, yr = y + 5;
      Lr.forEach((r, i) => { T(doc, r[0], M + 6, yl, 62, { color: GREY }); if (r[0] === 'Address') { const b = P(doc, ': ' + (r[1] || ''), M + 70, yl, half - 76, { size: 8 }); yl = b + 3; } else { T(doc, ': ' + (r[1] || ''), M + 70, yl, half - 76, { bold: i < 3 }); yl += 13; } });
      Rr.forEach(r => { T(doc, r[0], M + half + 6, yr, 62, { color: GREY }); T(doc, ': ' + (r[1] || ''), M + half + 70, yr, half - 76, { bold: true }); yr += 13; });
      const h = Math.max(yl, yr) - y + 3;
      rect(doc, M, y, CW, h); vl(doc, M + half, y, y + h); y += h;
    } else {
      T(doc, 'Challan ' + ch.number + ' - ' + (ch.party_name || '') + ' (continued)', M, y + 4, CW, { bold: true, size: 9, color: accent }); y += 18;
    }
    return y + 6;
  };
  let first = true;
  do {
    let y = drawHead(first);
    const limitLast = PH - M - 120, limitFull = PH - M - 24;
    const capLast = Math.floor((limitLast - y - rowH) / rowH);
    const capFull = Math.floor((limitFull - y - rowH) / rowH);
    const isLast = remaining.length <= capLast * cols;
    const cap = isLast ? capLast : capFull;
    let take = cap * cols; if (!isLast && remaining.length <= take) take = Math.max(1, remaining.length - cols);
    const chunk = remaining.splice(0, take);
    const rowsUsed = isLast ? Math.max(Math.ceil(chunk.length / cols), Math.min(4, capLast)) : cap;
    // headers
    for (let b = 0; b < cols; b++) {
      const x = M + b * bw;
      rect(doc, x, y, bw, rowH, { fill: accent, color: accent });
      const w1 = 26, w2 = (bw - w1) / 2;
      T(doc, 'No.', x + 2, y + 4, w1 - 4, { bold: true, size: 7, color: '#fff', align: 'center' });
      T(doc, 'Taka No.', x + w1 + 2, y + 4, w2 - 4, { bold: true, size: 7, color: '#fff', align: 'center' });
      T(doc, 'Meters', x + w1 + w2 + 2, y + 4, w2 - 6, { bold: true, size: 7, color: '#fff', align: 'right' });
    }
    const ty = y + rowH;
    for (let b = 0; b < cols; b++) {
      const x = M + b * bw; const w1 = 26, w2 = (bw - w1) / 2;
      rect(doc, x, ty, bw, rowsUsed * rowH);
      vl(doc, x + w1, ty, ty + rowsUsed * rowH, { lw: 0.4 }); vl(doc, x + w1 + w2, ty, ty + rowsUsed * rowH, { lw: 0.4 });
      for (let r = 0; r < rowsUsed; r++) {
        const t = chunk[b * rowsUsed + r];
        if (r > 0) hl(doc, x, x + bw, ty + r * rowH, { lw: 0.2, color: '#bbb' });
        if (t) {
          T(doc, t.sno, x + 2, ty + r * rowH + 4, w1 - 4, { size: 7.5, align: 'center', color: GREY });
          T(doc, t.taka_no, x + w1 + 2, ty + r * rowH + 4, w2 - 4, { size: 8, align: 'center' });
          T(doc, Number(t.meters).toFixed(2), x + w1 + w2 + 2, ty + r * rowH + 4, w2 - 6, { size: 8, align: 'right' });
        }
      }
    }
    y = ty + rowsUsed * rowH + 8;
    if (isLast) {
      rect(doc, M, y, CW, 22, { fill: LIGHT });
      T(doc, 'TOTAL TAKA : ' + ch.total_taka, M + 8, y + 7, CW / 2 - 10, { bold: true, size: 10, color: accent });
      T(doc, 'TOTAL METERS : ' + Number(ch.total_meters).toFixed(2), M + CW / 2, y + 7, CW / 2 - 8, { bold: true, size: 10, color: accent, align: 'right' });
      y += 28;
      T(doc, 'Remark:', M, y, 50, { bold: true, size: 8 }); P(doc, ch.remark || '', M + 45, y, CW - 45, { size: 8 });
      const sy = PH - M - 40;
      hl(doc, M, M + 130, sy, { lw: 0.5 }); T(doc, 'Receiver\'s Signature', M, sy + 3, 130, { size: 7.5 });
      hl(doc, M + CW - 150, M + CW, sy, { lw: 0.5 }); T(doc, 'For ' + C.name, M + CW - 150, sy + 3, 150, { size: 7.5, align: 'center', bold: true });
    }
    first = false;
  } while (remaining.length > 0);
  doc.end(); return doc;
}

// ============================ RECEIPT ================================
function receiptPdf(r, allocs, customer, outstanding, S) {
  const doc = newDoc({ title: 'Receipt ' + r.number });
  const accent = S.invoice_accent || '#0B1F4B';
  const C = company(S, 'receipt');
  doc.addPage(); let y = M;
  rect(doc, M, y, CW, 20, { fill: accent, color: accent });
  T(doc, 'PAYMENT RECEIPT', M, y + 5, CW, { bold: true, size: 11, color: '#fff', align: 'center' }); y += 20;
  y = letterhead(doc, C, S, accent, y);
  rect(doc, M, y, CW, 30);
  T(doc, 'Receipt No. : ' + r.number, M + 8, y + 10, CW / 2, { bold: true, size: 10 });
  T(doc, 'Date : ' + fmtDate(r.date), M + CW / 2, y + 10, CW / 2 - 8, { bold: true, size: 10, align: 'right' });
  y += 38;
  const rows = [['Received with thanks from', customer.name], ['Address', [customer.billing_address, customer.city].filter(Boolean).join(', ')], ['GSTIN', customer.gstin || ''],
    ['Amount', '₹ ' + inr(r.amount)], ['Amount in words', amountInWords(r.amount)], ['Payment mode', r.mode || ''],
    ['Bank', r.bank || ''], ['Transaction / UTR', r.txn_id || ''], ['Cheque No.', r.cheque_no || ''], ['Remarks', r.remarks || '']].filter(x => x[1] || x[0] === 'Amount');
  rows.forEach(rw => { T(doc, rw[0], M + 6, y, 120, { color: GREY, size: 8.5 }); y = P(doc, ': ' + rw[1], M + 130, y, CW - 136, { bold: rw[0] === 'Amount' || rw[0].startsWith('Received'), size: rw[0] === 'Amount' ? 11 : 9 }) + 5; });
  y += 4;
  if (allocs.length) {
    T(doc, 'Adjusted against invoices', M, y, CW, { bold: true, size: 8.5, color: accent }); y += 14;
    rect(doc, M, y, CW, 15, { fill: accent, color: accent });
    T(doc, 'Invoice No.', M + 6, y + 4, 150, { bold: true, size: 8, color: '#fff' }); T(doc, 'Invoice Date', M + 190, y + 4, 100, { bold: true, size: 8, color: '#fff' }); T(doc, 'Amount Adjusted', M + CW - 150, y + 4, 144, { bold: true, size: 8, color: '#fff', align: 'right' });
    y += 15;
    allocs.forEach(a => { rect(doc, M, y, CW, 15); T(doc, a.number, M + 6, y + 4, 170, { size: 8.5 }); T(doc, fmtDate(a.date), M + 190, y + 4, 100, { size: 8.5 }); T(doc, inr(a.amount), M + CW - 150, y + 4, 144, { size: 8.5, align: 'right' }); y += 15; });
    const adj = allocs.reduce((s, a) => s + a.amount, 0);
    if (r.amount - adj > 0.004) { T(doc, 'Balance kept as advance / on account: ' + inr(r.amount - adj), M, y + 4, CW, { size: 8.5, color: GREY }); y += 16; }
    y += 6;
  }
  rect(doc, M, y, CW, 22, { fill: LIGHT });
  T(doc, 'Total outstanding of this party (as on today)', M + 8, y + 7, 300, { size: 8.5 });
  T(doc, '₹ ' + inr(outstanding), M + CW - 160, y + 6, 152, { bold: true, size: 10, align: 'right', color: accent });
  y += 34;
  T(doc, 'For ' + C.name, M + CW - 170, y, 170, { bold: true, size: 8.5, align: 'center', color: accent });
  const sig = dataImage(S.signature);
  if (sig) { try { doc.image(sig, M + CW - 135, y + 12, { fit: [100, 36] }); } catch (e) {} }
  y += 56;
  hl(doc, M + CW - 160, M + CW, y, { lw: 0.5 }); T(doc, 'Authorised Signatory', M + CW - 170, y + 3, 170, { size: 7.5, align: 'center' });
  if (r.status === 'cancelled') { doc.font('B').fontSize(70).fillColor('#cc0000').opacity(0.18); doc.text('CANCELLED', M, 300, { width: CW, align: 'center', lineBreak: false }); doc.opacity(1); }
  doc.end(); return doc;
}

// ============================ GENERIC TABLE ================================
// spec: {title, subtitle, columns:[{key,label,type,w}], rows, totals:{key:value}, company}
function fmtCell(v, type) {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'money') return inr(v);
  if (type === 'date') return fmtDate(v);
  if (type === 'num') return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  return String(v);
}
function tablePdf(spec, S) {
  const landscape = spec.columns.length > 7;
  const doc = newDoc({ title: spec.title, landscape });
  const accent = S.invoice_accent || '#0B1F4B';
  const pw = landscape ? PH : PW, ph = landscape ? PW : PH, cw = pw - 2 * M;
  const tw = spec.columns.reduce((s, c) => s + (c.w || 1), 0);
  const widths = spec.columns.map(c => (c.w || 1) / tw * cw);
  const xs = []; let ax = M; widths.forEach(w => { xs.push(ax); ax += w; });
  const fs = spec.columns.length > 10 ? 6.5 : 7.5;
  const rightAlign = c => c.type === 'money' || c.type === 'num';
  const head = () => {
    doc.addPage(); let y = M;
    T(doc, S.company_name, M, y, cw, { bold: true, size: 14, color: accent, h: 18 }); y += 18;
    T(doc, spec.title, M, y, cw, { bold: true, size: 11, h: 15 }); y += 15;
    if (spec.subtitle) { T(doc, spec.subtitle, M, y, cw, { size: 8, color: GREY }); y += 11; }
    hl(doc, M, M + cw, y + 2, { lw: 1.4, color: GOLD }); y += 8;
    rect(doc, M, y, cw, 16, { fill: accent, color: accent });
    spec.columns.forEach((c, i) => T(doc, c.label, xs[i] + 2, y + 5, widths[i] - 4, { bold: true, size: fs, color: '#fff', align: rightAlign(c) ? 'right' : 'left' }));
    return y + 16;
  };
  let y = head();
  const lim = ph - M - 20;
  const drawRow = (r, bold, fill) => {
    let h = 12;
    spec.columns.forEach((c, i) => { if (!rightAlign(c)) h = Math.max(h, H(doc, fmtCell(r[c.key], c.type), widths[i] - 4, { size: fs }) + 5); });
    if (y + h > lim) { y = head(); }
    if (fill) rect(doc, M, y, cw, h, { fill: LIGHT, color: '#999' });
    spec.columns.forEach((c, i) => {
      const s = fmtCell(r[c.key], c.type);
      if (rightAlign(c)) T(doc, s, xs[i] + 2, y + 3, widths[i] - 4, { size: fs, align: 'right', bold });
      else P(doc, s, xs[i] + 2, y + 3, widths[i] - 4, { size: fs, bold });
    });
    hl(doc, M, M + cw, y + h, { lw: 0.25, color: '#ccc' });
    y += h;
  };
  spec.rows.forEach(r => drawRow(r, false, false));
  if (!spec.rows.length) { T(doc, 'No records found for the selected filters.', M, y + 8, cw, { size: 9, color: GREY }); y += 20; }
  if (spec.totals) drawRow(spec.totals, true, true);
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    T(doc, 'Generated on ' + new Date().toLocaleString('en-IN') + '   |   Page ' + (i + 1) + ' of ' + range.count, M, ph - M - 6, cw, { size: 6.5, color: GREY, align: 'center' });
  }
  doc.end(); return doc;
}

module.exports = { invoicePdf, challanPdf, receiptPdf, tablePdf };
