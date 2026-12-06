const path = require('path');
const fs = require('fs');
const { hashPassword } = require('./util');

const isVercel = !!process.env.VERCEL;
const DATA_DIR = isVercel ? '/tmp' : path.join(__dirname, 'data');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const DB_PATH = path.join(DATA_DIR, 'billing.db');

let rawDb = null;
let isSqlJs = false;
let sqlJsDb = null;

// On Vercel, use sql.js to avoid native C++ crashes on OverlayFS
if (!isVercel) {
  try {
    const req = eval('require');
    const { DatabaseSync } = req('node:sqlite');
    rawDb = new DatabaseSync(DB_PATH);
    rawDb.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  } catch (e) {
    rawDb = null;
  }
}

let initPromise = null;

function ensureDb() {
  if (rawDb || sqlJsDb) return Promise.resolve();
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const initSqlJs = require('sql.js');
    let wasmPath;
    try { wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm'); } catch (e) {}
    const opts = {};
    if (wasmPath && fs.existsSync(wasmPath)) {
      opts.locateFile = file => file.endsWith('.wasm') ? wasmPath : file;
    }
    const SQL = await initSqlJs(opts);
    let fileBuffer = null;
    if (fs.existsSync(DB_PATH)) {
      try { fileBuffer = fs.readFileSync(DB_PATH); } catch (e) {}
    }
    sqlJsDb = fileBuffer ? new SQL.Database(fileBuffer) : new SQL.Database();
    sqlJsDb.exec('PRAGMA foreign_keys=ON;');
    isSqlJs = true;
    initTables();
  })();

  return initPromise;
}

function saveSqlJs() {
  if (isSqlJs && sqlJsDb) {
    try {
      const data = sqlJsDb.export();
      fs.writeFileSync(DB_PATH, Buffer.from(data));
    } catch (e) {
      console.error('Error writing DB to disk:', e);
    }
  }
}

const db = {
  exec(sql) {
    if (rawDb) return rawDb.exec(sql);
    if (!sqlJsDb) throw new Error('DB not ready');
    sqlJsDb.exec(sql);
    if (/\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i.test(sql)) {
      saveSqlJs();
    }
  },
  prepare(sql) {
    if (rawDb) return rawDb.prepare(sql);
    if (!sqlJsDb) throw new Error('DB not ready');
    return {
      all(...params) {
        const p = params.flat().map(v => (v === undefined || v === '' ? null : v));
        const stmt = sqlJsDb.prepare(sql);
        if (p.length) stmt.bind(p);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
      },
      get(...params) {
        const p = params.flat().map(v => (v === undefined || v === '' ? null : v));
        const stmt = sqlJsDb.prepare(sql);
        if (p.length) stmt.bind(p);
        let row;
        if (stmt.step()) row = stmt.getAsObject();
        stmt.free();
        return row;
      },
      run(...params) {
        const p = params.flat().map(v => (v === undefined || v === '' ? null : v));
        sqlJsDb.run(sql, p);
        const lastId = sqlJsDb.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0] || 0;
        const changes = sqlJsDb.exec('SELECT changes() AS c')[0]?.values[0]?.[0] || 0;
        saveSqlJs();
        return { lastInsertRowid: lastId, changes };
      }
    };
  }
};

const DEFAULT_SETTINGS = {
  company_name: 'MAA KRUPA CREATION', gstin: '24EPIPK0299J2ZJ', pan: 'EPIPK0299J',
  address: 'Surat, Gujarat, India', city: 'Surat', state: 'Gujarat', state_code: '24', pin: '',
  phone: '', email: '', tagline: 'Textile Manufacturer & Exporter',
  invoice_address: '', invoice_phone: '', invoice_email: '',
  challan_address: '', challan_phone: '', challan_email: '',
  receipt_address: '', receipt_phone: '', receipt_email: '',
  bank_name: '', bank_account: '', bank_ifsc: '', bank_branch: '', bank_holder: '',
  invoice_prefix: 'MK', challan_prefix: 'MC', receipt_prefix: 'RC', credit_note_prefix: 'CN', debit_note_prefix: 'DN',
  fy_start_month: '4', default_terms_days: '30',
  gst_rates: '0,0.25,3,5,12,18,28', default_gst: '5',
  units: 'Meters,Pieces,Kg,Taka,Set,Nos,Bags',
  invoice_accent: '#0B1F4B', challan_accent: '#0B1F4B', show_bank_on_invoice: '1',
  invoice_title: 'TAX INVOICE', challan_title: 'MILL SEND CHALLAN', challan_columns: '3',
  invoice_copies: 'Original for Recipient,Duplicate for Supplier,Triplicate for Transporter',
  invoice_terms: '1. Goods once sold will not be taken back or exchanged.\n2. Interest @18% p.a. will be charged on overdue payments.\n3. Subject to Surat jurisdiction only.\n4. E. & O.E.',
  invoice_declaration: 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
  logo: '', signature: ''
};

function initTables() {
  db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff', active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY, ts TEXT DEFAULT CURRENT_TIMESTAMP, user TEXT, action TEXT, entity TEXT, entity_id INTEGER, detail TEXT);

CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact_person TEXT, mobile TEXT, whatsapp TEXT, email TEXT,
  billing_address TEXT, shipping_address TEXT, city TEXT, state TEXT, state_code TEXT, pin TEXT,
  gstin TEXT, pan TEXT, customer_type TEXT DEFAULT 'Regular', opening_balance REAL DEFAULT 0,
  credit_limit REAL DEFAULT 0, credit_days INTEGER DEFAULT 30, broker TEXT, notes TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cust_name ON customers(lower(name)) WHERE active=1;

CREATE TABLE IF NOT EXISTS suppliers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact_person TEXT, mobile TEXT, email TEXT, address TEXT,
  city TEXT, state TEXT, state_code TEXT, pin TEXT, gstin TEXT, pan TEXT, opening_balance REAL DEFAULT 0,
  notes TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sup_name ON suppliers(lower(name)) WHERE active=1;

CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT, hsn TEXT, unit TEXT DEFAULT 'Meters',
  purchase_rate REAL DEFAULT 0, selling_rate REAL DEFAULT 0, gst_rate REAL DEFAULT 5, description TEXT,
  track_stock INTEGER DEFAULT 1, opening_stock REAL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS stock_adjust(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id), date TEXT, qty REAL, reason TEXT, user TEXT);

CREATE TABLE IF NOT EXISTS challans(
  id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, seq INTEGER, date TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id), party_name TEXT, address TEXT, gstin TEXT, agent TEXT,
  item_name TEXT, master_name TEXT, program TEXT, lot_no TEXT, marka TEXT, transport TEXT, lr_no TEXT, batch_no TEXT,
  remark TEXT, status TEXT DEFAULT 'Sent', total_taka INTEGER DEFAULT 0, total_meters REAL DEFAULT 0,
  invoice_id INTEGER, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS challan_taka(
  id INTEGER PRIMARY KEY, challan_id INTEGER NOT NULL REFERENCES challans(id) ON DELETE CASCADE,
  sno INTEGER, taka_no TEXT, meters REAL);

CREATE TABLE IF NOT EXISTS invoices(
  id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, seq INTEGER, fy TEXT, date TEXT NOT NULL, due_date TEXT,
  customer_id INTEGER NOT NULL REFERENCES customers(id), party_name TEXT, gstin TEXT,
  billing_address TEXT, shipping_address TEXT, state TEXT, state_code TEXT, broker TEXT,
  challan_id INTEGER, challan_no TEXT, eway_no TEXT, transporter TEXT, transporter_id TEXT, vehicle_no TEXT,
  tax_mode TEXT DEFAULT 'auto', supply_type TEXT, subtotal REAL, discount REAL, taxable REAL,
  cgst REAL, sgst REAL, igst REAL, round_off REAL, total REAL, amount_words TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'active', cancel_reason TEXT, cancelled_at TEXT,
  created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
CREATE INDEX IF NOT EXISTS ix_inv_cust ON invoices(customer_id);
CREATE TABLE IF NOT EXISTS invoice_items(
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  sno INTEGER, product_id INTEGER, description TEXT, hsn TEXT, qty REAL, unit TEXT, rate REAL,
  disc_pct REAL, gross REAL, taxable REAL, gst_pct REAL, gst_amt REAL, total REAL);

CREATE TABLE IF NOT EXISTS receipts(
  id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, seq INTEGER, date TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id), amount REAL NOT NULL, mode TEXT, bank TEXT,
  txn_id TEXT, cheque_no TEXT, remarks TEXT, status TEXT NOT NULL DEFAULT 'active', cancel_reason TEXT,
  created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS receipt_alloc(
  id INTEGER PRIMARY KEY, receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount REAL NOT NULL);

CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL, type TEXT NOT NULL, date TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id), invoice_id INTEGER, amount REAL NOT NULL,
  taxable REAL, cgst REAL, sgst REAL, igst REAL, gst_pct REAL DEFAULT 0, reason TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS purchases(
  id INTEGER PRIMARY KEY, bill_no TEXT NOT NULL, date TEXT NOT NULL, due_date TEXT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id), taxable REAL, cgst REAL, sgst REAL, igst REAL,
  round_off REAL, total REAL, notes TEXT, status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS ux_purchase ON purchases(supplier_id, lower(bill_no)) WHERE status='active';
CREATE TABLE IF NOT EXISTS purchase_items(
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id INTEGER, description TEXT, hsn TEXT, qty REAL, unit TEXT, rate REAL, taxable REAL, gst_pct REAL, gst_amt REAL, total REAL);
CREATE TABLE IF NOT EXISTS purchase_payments(
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  purchase_id INTEGER, amount REAL NOT NULL, mode TEXT, reference TEXT, remarks TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, v);
  }

  if (db.prepare('SELECT COUNT(*) c FROM users').get().c === 0) {
    db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)')
      .run('admin', 'Administrator', hashPassword('admin123'), 'admin');
  }
}

if (rawDb) {
  initTables();
}

const getSettings = () => {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
};

function tx(fn) {
  if (rawDb) rawDb.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    if (rawDb) rawDb.exec('COMMIT');
    else saveSqlJs();
    return r;
  } catch (e) {
    if (rawDb) try { rawDb.exec('ROLLBACK'); } catch (_) {}
    throw e;
  }
}

function audit(user, action, entity, entityId, detail) {
  db.prepare('INSERT INTO audit_log(user,action,entity,entity_id,detail) VALUES(?,?,?,?,?)')
    .run(user || 'system', action, entity, entityId ?? null, typeof detail === 'string' ? detail : JSON.stringify(detail ?? {}));
}

const nn = v => (v === undefined || v === '' ? null : v);
const q = (sql, ...p) => db.prepare(sql).all(...p.map(nn));
const q1 = (sql, ...p) => db.prepare(sql).get(...p.map(nn));
const run = (sql, ...p) => db.prepare(sql).run(...p.map(nn));

module.exports = { db, DB_PATH, DATA_DIR, getSettings, DEFAULT_SETTINGS, tx, audit, q, q1, run, nn, ensureDb };
