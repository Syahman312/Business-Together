// BUSINESS TRACKER — Apps Script backend (phase 1: core).
// Setup steps are in README.md. Script Properties needed: SHEET_ID, ROOT_FOLDER_ID, OAUTH_CLIENT_ID (SUMMARY_KEY comes in phase 8).
const VERSION = '2026-12-06.1';
const TZ = 'Asia/Kuala_Lumpur';

// Every data table gets these columns. syncedAt is set by the server on every write and is what
// devices pull by, so a phone with a wrong clock still sends and receives every change.
const COMMON = ['id', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'deletedAt', 'status', 'syncedAt'];
const TABLES = {
  Accounts: ['name', 'type', 'openingBalance', 'order', 'logo'],
  Categories: ['name', 'kind', 'parentId', 'group'],
  Transactions: ['date', 'kind', 'amount', 'accountId', 'toAccountId', 'categoryId', 'partyId', 'shop', 'note', 'fileId', 'fileUrl', 'invoiceId', 'billId', 'recurringId', 'ledgerRef'],
  Customers: ['name', 'phone', 'email', 'address', 'terms'],
  Suppliers: ['name', 'phone', 'email', 'address', 'terms'],
  Items: ['name', 'unitPrice', 'kind', 'active'],
  Invoices: ['number', 'customerId', 'issueDate', 'dueDate', 'subtotal', 'discount', 'total', 'paid', 'docStatus', 'pdfFileId', 'lastReminderAt', 'reminderCount'],
  InvoiceLines: ['invoiceId', 'itemId', 'description', 'qty', 'unitPrice', 'amount'],
  Quotes: ['number', 'customerId', 'issueDate', 'dueDate', 'validUntil', 'subtotal', 'discount', 'total', 'docStatus', 'convertedInvoiceId'],
  Bills: ['number', 'supplierId', 'billDate', 'dueDate', 'total', 'paid', 'docStatus', 'fileId'],
  Recurring: ['name', 'kind', 'amount', 'accountId', 'categoryId', 'frequency', 'nextDate', 'endDate'],
  Targets: ['month', 'type', 'categoryId', 'amount'],
  Closes: ['month', 'checklist', 'lockedAt', 'lockedBy', 'unlockedAt', 'unlockedBy'],
};
const PLAIN = { Members: ['email', 'name', 'role', 'active'], Log: ['at', 'email', 'device', 'action', 'table', 'recordId', 'summary', 'before', 'after'], Settings: ['key', 'value'] };
// Tables the app may write in this phase. Later phases add to this list.
const WRITABLE = ['Accounts', 'Categories', 'Transactions'];
const NUMBERS = ['openingBalance', 'order', 'amount', 'terms', 'unitPrice', 'subtotal', 'discount', 'total', 'paid', 'qty', 'reminderCount'];
const cols = t => COMMON.concat(TABLES[t]);

/* ---------------- entry points ---------------- */
function doGet() { return out({ ok: true, msg: 'Business Tracker is running', v: VERSION }); }

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const me = auth(req.token);
    if (req.action === 'sync') return out(sync(req, me));
    if (req.action === 'upload') return out(upload(req, me));
    return out({ error: 'Unknown request: ' + req.action });
  } catch (err) {
    return out({ error: String(err && err.message || err), code: err && err.code || '' });
  }
}
const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const prop = k => { const v = PropertiesService.getScriptProperties().getProperty(k); if (!v) throw fail('Script Property ' + k + ' is not set', 'setup'); return v; };
function fail(msg, code) { const e = new Error(msg); e.code = code; return e; }

/* ---------------- sign-in: Google ID token + Members tab ---------------- */
function auth(token) {
  if (!token || typeof token !== 'string') throw fail('Please sign in', 'auth');
  const cache = CacheService.getScriptCache();
  const key = 'tok:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  let email = cache.get(key);
  if (!email) {
    const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw fail('Sign-in expired. Please sign in again.', 'auth');
    const t = JSON.parse(r.getContentText());
    if (t.aud !== prop('OAUTH_CLIENT_ID')) throw fail('Sign-in is for a different app', 'auth');
    if (String(t.email_verified) !== 'true') throw fail('Google email is not verified', 'auth');
    if (!/^(https:\/\/)?accounts\.google\.com$/.test(t.iss)) throw fail('Sign-in not issued by Google', 'auth');
    email = String(t.email).toLowerCase();
    const left = Math.min(600, +t.exp - Math.floor(Date.now() / 1000));   // never trust a token past its expiry
    if (left > 5) cache.put(key, email, left);
  }
  // Checked on every request (not cached) so removing someone from Members takes effect at once
  const m = members().find(x => x.email === email && x.active);
  if (!m) throw fail(email + ' is not a member of this business', 'not_member');
  return m;
}
function members() {
  return readPlain('Members').map(r => ({ email: String(r.email).trim().toLowerCase(), name: String(r.name || ''), role: r.role === 'owner' ? 'owner' : 'partner', active: r.active === true || /^(true|yes|1)$/i.test(String(r.active)) }));
}

/* ---------------- sync: push changes, then pull everything newer than `since` ---------------- */
function sync(req, me) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw fail('The other phone is syncing. Trying again shortly.', 'busy');
  try {
    const ss = book(), device = String(req.device || '').slice(0, 20), results = [], cache = {};
    (Array.isArray(req.changes) ? req.changes.slice(0, 500) : []).forEach(c => {
      try { results.push(applyChange(ss, cache, c, me, device)); }
      catch (err) { results.push({ id: c && c.row && c.row.id, error: String(err.message || err) }); }
    });
    const now = new Date().toISOString(), since = String(req.since || ''), rows = [];
    WRITABLE.forEach(t => readTable(ss, t, cache).list.forEach(r => { if (!since || String(r.syncedAt) > since) rows.push({ table: t, row: r }); }));
    return { ok: true, now: now, results: results, rows: rows, members: members().filter(m => m.active).map(m => ({ email: m.email, name: m.name, role: m.role })), me: { email: me.email, role: me.role }, v: VERSION };
  } finally { lock.releaseLock(); }
}

function applyChange(ss, cache, c, me, device) {
  const table = c && c.table;
  if (WRITABLE.indexOf(table) < 0) throw new Error('Table not allowed: ' + table);
  const inc = clean(table, c.row);
  if (!/^[\w-]{8,64}$/.test(inc.id)) throw new Error('Bad id');
  const T = readTable(ss, table, cache), old = T.byId[inc.id] || null;
  const now = new Date().toISOString();
  const win = resolve(old, inc);
  if (win === 'stale') {   // someone saved a newer version first: keep theirs, keep this one in the Log
    log(ss, me, device, 'conflict', table, inc.id, 'Older edit not applied (a newer one was saved first)', inc, old);
    return { id: inc.id, stale: true };
  }
  if (inc.deletedAt && !(old && old.deletedAt)) canDelete(me, old);
  // the server, not the device, decides who made the row and when
  inc.createdAt = old ? old.createdAt : (inc.createdAt || now);
  inc.createdBy = old ? old.createdBy : me.email;
  inc.updatedBy = me.email;
  inc.status = old ? old.status : 'approved';   // approval rules arrive in phase 4
  inc.syncedAt = now;
  const vals = cols(table).map(k => inc[k] === undefined || inc[k] === null ? '' : inc[k]);
  const sh = ss.getSheetByName(table);
  if (old) sh.getRange(T.rowNo[inc.id], 1, 1, vals.length).setValues([vals]);
  else { sh.appendRow(vals); T.rowNo[inc.id] = sh.getLastRow(); T.list.push(inc); }
  if (old) T.list[T.list.indexOf(old)] = inc;
  T.byId[inc.id] = inc;
  if (table === 'Transactions' && inc.fileId && !inc.deletedAt) { try { fileReceipt(inc); } catch (x) {} }
  const action = !old ? 'create' : inc.deletedAt && !old.deletedAt ? 'delete' : !inc.deletedAt && old.deletedAt ? 'restore' : 'update';
  log(ss, me, device, action, table, inc.id, summary(action, table, inc, old), old, inc);
  return { id: inc.id, ok: true };
}

// Last write wins per row, by the device's updatedAt. Equal times: the incoming one wins (same device re-sending).
function resolve(old, inc) {
  if (!old) return 'new';
  return String(inc.updatedAt || '') < String(old.updatedAt || '') ? 'stale' : 'win';
}

function canDelete(me, old) {
  if (me.role === 'owner' || !old) return;
  const age = Date.now() - new Date(old.createdAt).getTime();
  if (old.createdBy !== me.email || !(age < 24 * 3600 * 1000)) throw new Error('Only the owner can delete this (partners can delete their own entries for 24 hours)');
}

// Keep only known columns, numbers as numbers with 2 decimals, text trimmed
function clean(table, row) {
  if (!row || typeof row !== 'object') throw new Error('No row');
  const o = {};
  cols(table).forEach(k => {
    let v = row[k];
    if (v === undefined || v === null || v === '') { o[k] = ''; return; }
    if (NUMBERS.indexOf(k) >= 0) { v = Number(v); if (!isFinite(v)) throw new Error(k + ' is not a number'); o[k] = Math.round(v * 100) / 100; }
    else o[k] = String(v).slice(0, 2000);
  });
  ['date', 'issueDate', 'dueDate', 'billDate'].forEach(k => { if (o[k] && !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) throw new Error(k + ' must be YYYY-MM-DD'); });
  return o;
}

function summary(action, table, r, old) {
  const what = table === 'Transactions' ? (r.kind || 'entry') + ' ' + (r.shop || '') + ' RM ' + Number(r.amount || 0).toFixed(2) : table.replace(/s$/, '') + ' ' + (r.name || r.number || r.id);
  if (action !== 'update' || !old) return { create: 'Added ', delete: 'Deleted ', restore: 'Restored ' }[action] + what.trim();
  const ch = TABLES[table].filter(k => String(old[k]) !== String(r[k]) && k !== 'fileUrl').map(k => k + ': ' + (old[k] === '' ? '—' : old[k]) + ' → ' + (r[k] === '' ? '—' : r[k]));
  return 'Edited ' + what.trim() + (ch.length ? ' (' + ch.join(', ') + ')' : '');
}

/* ---------------- sheet helpers ---------------- */
function book() { return SpreadsheetApp.openById(prop('SHEET_ID')); }

function readTable(ss, t, cache) {
  if (cache[t]) return cache[t];
  const sh = ss.getSheetByName(t); if (!sh) throw fail('Tab ' + t + ' is missing — run setup() in Apps Script', 'setup');
  const C = cols(t), vals = sh.getDataRange().getValues(), T = { list: [], byId: {}, rowNo: {} };
  for (let i = 1; i < vals.length; i++) {
    if (!vals[i][0]) continue;
    const r = {}; C.forEach((k, j) => r[k] = norm(vals[i][j], k));
    T.list.push(r); T.byId[r.id] = r; T.rowNo[r.id] = i + 1;
  }
  return (cache[t] = T);
}
// Sheets may turn "2026-12-04" into a date on its own; turn it back into the stored text
function norm(v, k) {
  if (v instanceof Date) return /At$/.test(k) ? v.toISOString() : Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  if (typeof v === 'number' && NUMBERS.indexOf(k) < 0) return String(v);
  return v;
}
function readPlain(t) {
  const sh = book().getSheetByName(t); if (!sh) return [];
  const vals = sh.getDataRange().getValues(), h = vals[0] || [];
  return vals.slice(1).filter(r => r[0] !== '').map(r => { const o = {}; h.forEach((k, j) => o[k] = r[j]); return o; });
}
function log(ss, me, device, action, table, id, text, before, after) {
  ss.getSheetByName('Log').appendRow([new Date().toISOString(), me.email, device, action, table, id, text, before ? JSON.stringify(before) : '', after ? JSON.stringify(after) : '']);
}

/* ---------------- Drive: receipts filed by month ---------------- */
function upload(req, me) {
  if (!/^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(req.mime || '')) throw new Error('Only photos and PDFs can be uploaded');
  if (!req.data || req.data.length > 14 * 1024 * 1024) throw new Error('File is too big (max 10 MB)');
  const ext = req.mime === 'application/pdf' ? 'pdf' : req.mime.split('/')[1].replace('jpeg', 'jpg');
  const blob = Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, receiptName(req.date, req.shop, req.amount, ext));
  const f = monthFolder('Receipts', req.date).createFile(blob);
  f.setDescription('Uploaded by ' + me.email);
  return { fileId: f.getId(), url: f.getUrl() };
}
function receiptName(date, shop, amount, ext) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const s = String(shop || 'Receipt').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '') .slice(0, 40) || 'Receipt';
  return d + '_' + s + '_' + (Number(amount) || 0).toFixed(2) + '.' + ext;
}
function monthFolder(kind, date) {
  const root = DriveApp.getFolderById(prop('ROOT_FOLDER_ID'));
  const sub = (p, n) => { const it = p.getFoldersByName(n); return it.hasNext() ? it.next() : p.createFolder(n); };
  const m = /^\d{4}-\d{2}/.test(date || '') ? date.slice(0, 7) : Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  return sub(sub(root, kind), m);
}
// When an expense's shop / date / amount changes, rename the file and move it to the right month
function fileReceipt(r) {
  const f = DriveApp.getFileById(r.fileId), ext = (f.getName().match(/\.(\w+)$/) || [, 'jpg'])[1];
  const want = receiptName(r.date, r.shop, r.amount, ext);
  if (f.getName() !== want) f.setName(want);
  const folder = monthFolder('Receipts', r.date), ps = f.getParents();
  if (!ps.hasNext() || ps.next().getId() !== folder.getId()) f.moveTo(folder);
}

/* ---------------- run once from the editor ---------------- */
// Creates every tab with its headers, default categories and settings, and the Drive folders.
// Safe to run again: it only adds what is missing.
function setup() {
  const ss = book();
  Object.keys(TABLES).forEach(t => ensureTab(ss, t, cols(t)));
  Object.keys(PLAIN).forEach(t => ensureTab(ss, t, PLAIN[t]));
  const cats = ss.getSheetByName('Categories');
  if (cats.getLastRow() < 2) {
    const now = new Date().toISOString(), me = Session.getEffectiveUser().getEmail();
    const seed = [['Sales', 'income', 'other'], ['Other income', 'income', 'other'], ['Stock & materials', 'expense', 'costOfSales'], ['Packaging', 'expense', 'costOfSales'],
      ['Delivery & postage', 'expense', 'costOfSales'], ['Rent', 'expense', 'opex'], ['Utilities', 'expense', 'opex'], ['Phone & internet', 'expense', 'opex'],
      ['Advertising', 'expense', 'opex'], ['Software & apps', 'expense', 'opex'], ['Transport & fuel', 'expense', 'opex'], ['Bank fees', 'expense', 'opex'], ['Other expenses', 'expense', 'other']];
    seed.forEach(s => cats.appendRow(cols('Categories').map(k => ({ id: Utilities.getUuid(), createdAt: now, createdBy: me, updatedAt: now, updatedBy: me, status: 'approved', syncedAt: now, name: s[0], kind: s[1], group: s[2] })[k] || '')));
  }
  const st = ss.getSheetByName('Settings');
  if (st.getLastRow() < 2) [['businessName', 'My Business'], ['invoicePrefix', 'INV-'], ['nextInvoiceNo', 1], ['defaultTerms', 14], ['approvalMode', 'partnerNeedsOwner'], ['taxRate', ''], ['digestEmail', 'off'], ['theme', 'dark']].forEach(r => st.appendRow(r));
  const m = ss.getSheetByName('Members');
  if (m.getLastRow() < 2) m.appendRow([Session.getEffectiveUser().getEmail(), 'Owner', 'owner', true]);
  ['Receipts', 'Invoices', 'Bills', 'Branding'].forEach(n => { const r = DriveApp.getFolderById(prop('ROOT_FOLDER_ID')); if (!r.getFoldersByName(n).hasNext()) r.createFolder(n); });
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { muteHttpExceptions: true });   // asks for the "connect to an external service" permission now
  return 'Setup done';
}
function ensureTab(ss, name, headers) {
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  const have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
  if (have.join('|') !== headers.slice(0, have.length).join('|')) throw new Error('Tab ' + name + ' has different headers than expected — fix or rename it first');
  if (have.length < headers.length) sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // plain text so Sheets does not turn dates and phone numbers into something else
  headers.forEach((h, j) => { if (NUMBERS.indexOf(h) < 0) sh.getRange(1, j + 1, sh.getMaxRows(), 1).setNumberFormat('@'); });
}

/* ---------------- self-check: run testCore() in the editor, or `node tests/test.js` ---------------- */
function testCore() {
  const a = (c, m) => { if (!c) throw new Error('FAIL: ' + m); };
  a(resolve(null, { updatedAt: '2026-12-01' }) === 'new', 'new row');
  a(resolve({ updatedAt: '2026-12-02T10:00:00.000Z' }, { updatedAt: '2026-12-02T09:00:00.000Z' }) === 'stale', 'older edit loses');
  a(resolve({ updatedAt: '2026-12-02T09:00:00.000Z' }, { updatedAt: '2026-12-02T10:00:00.000Z' }) === 'win', 'newer edit wins');
  a(receiptName('2026-12-04', "Kedai Ah Seng & Co.", 380, 'jpg') === '2026-12-04_KedaiAhSengCo_380.00.jpg', 'receipt name');
  const c = clean('Transactions', { id: 'abcdefgh1', amount: '12.345', date: '2026-12-04', junk: 'x' });
  a(c.amount === 12.35 && c.junk === undefined && c.date === '2026-12-04', 'clean row');
  return 'All core tests passed';
}
