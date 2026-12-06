// BUSINESS TRACKER — Apps Script backend (phase 1: core).
// Phase 2 adds sales: customers, items, invoices, quotations, payments, invoice PDFs.
// Phase 3 adds suppliers, bills, recurring entries (posted by a daily trigger) and budgets.
// Phase 4 adds approvals, the activity log screen, restore and a 30-day purge of deleted rows.
// Phase 5 adds fixed assets, leases (MFRS), doubtful invoices and partner shares for the reports.
// Phase 6 adds WhatsApp reminders, the morning email digest and receipt reading (OCR).
// Setup steps are in README.md. Script Properties needed: SHEET_ID, ROOT_FOLDER_ID, OAUTH_CLIENT_ID (SUMMARY_KEY comes in phase 8).
const VERSION = '2026-12-09.1';
const TZ = 'Asia/Kuala_Lumpur';

// Every data table gets these columns. syncedAt is set by the server on every write and is what
// devices pull by, so a phone with a wrong clock still sends and receives every change.
const COMMON = ['id', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'deletedAt', 'status', 'syncedAt'];
const TABLES = {
  Accounts: ['name', 'type', 'openingBalance', 'order', 'logo'],
  Categories: ['name', 'kind', 'parentId', 'group'],
  Transactions: ['date', 'kind', 'amount', 'accountId', 'toAccountId', 'categoryId', 'partyId', 'shop', 'note', 'fileId', 'fileUrl', 'invoiceId', 'billId', 'recurringId', 'ledgerRef', 'assetId'],
  Customers: ['name', 'phone', 'email', 'address', 'terms', 'tin', 'regNo'],
  Suppliers: ['name', 'phone', 'email', 'address', 'terms', 'tin', 'regNo'],
  Items: ['name', 'unitPrice', 'kind', 'active'],
  Invoices: ['number', 'customerId', 'issueDate', 'dueDate', 'subtotal', 'discount', 'total', 'paid', 'docStatus', 'pdfFileId', 'lastReminderAt', 'reminderCount', 'doubtful'],
  InvoiceLines: ['invoiceId', 'itemId', 'description', 'qty', 'unitPrice', 'amount'],   // invoiceId may also be a quote's id
  Quotes: ['number', 'customerId', 'issueDate', 'dueDate', 'validUntil', 'subtotal', 'discount', 'total', 'docStatus', 'convertedInvoiceId'],
  Bills: ['number', 'supplierId', 'billDate', 'dueDate', 'total', 'paid', 'docStatus', 'fileId', 'categoryId', 'note', 'fileUrl'],
  Recurring: ['name', 'kind', 'amount', 'accountId', 'categoryId', 'frequency', 'nextDate', 'endDate', 'anchorDay'],   // anchorDay: day of month to keep, e.g. 31 → 30 Apr, 31 May
  Targets: ['month', 'type', 'categoryId', 'amount'],
  FixedAssets: ['name', 'purchaseDate', 'cost', 'accountId', 'lifeMonths', 'residual', 'disposalDate', 'disposalAmount', 'disposalAccountId', 'note'],
  Leases: ['name', 'startDate', 'endDate', 'monthlyPayment', 'rate', 'accountId', 'categoryId', 'note'],   // used by the MFRS reports only
  Closes: ['month', 'checklist', 'lockedAt', 'lockedBy', 'unlockedAt', 'unlockedBy'],
};
const PLAIN = { Members: ['email', 'name', 'role', 'active', 'share'], Log: ['at', 'email', 'device', 'action', 'table', 'recordId', 'summary', 'before', 'after'], Settings: ['key', 'value'] };
// Tables the app may write in this phase. Later phases add to this list.
const WRITABLE = ['Accounts', 'Categories', 'Transactions', 'Customers', 'Items', 'Invoices', 'InvoiceLines', 'Quotes', 'Suppliers', 'Bills', 'Recurring', 'Targets', 'FixedAssets', 'Leases'];
// Settings keys anyone signed in may read; only the owner may change them
const PROFILE = ['businessName', 'businessType', 'ssmNo', 'tin', 'msic', 'sstNo', 'address', 'phone', 'email', 'bankDetails', 'invoicePrefix', 'quotePrefix', 'defaultTerms', 'invoiceNote', 'fyEnd',
  'approvalMode', 'framework', 'eclRates', 'transitionDate', 'digestEmail', 'waTemplateFriendly', 'waTemplateFirm', 'waTemplateFinal'];
const NUMBERS = ['openingBalance', 'order', 'amount', 'terms', 'unitPrice', 'subtotal', 'discount', 'total', 'paid', 'qty', 'reminderCount', 'anchorDay', 'cost', 'lifeMonths', 'residual', 'disposalAmount', 'monthlyPayment', 'rate'];
const cols = t => COMMON.concat(TABLES[t]);

/* ---------------- entry points ---------------- */
function doGet() { return out({ ok: true, msg: 'Business Tracker is running', v: VERSION }); }

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const me = auth(req.token);
    if (req.action === 'sync') return out(sync(req, me));
    if (req.action === 'upload') return out(upload(req, me));
    if (req.action === 'settings') return out(saveSettings(req, me));
    if (req.action === 'pdf') return out(invoicePdf(req, me));
    if (req.action === 'decide') return out(decide(req, me));
    if (req.action === 'log') return out(readLog(req));
    if (req.action === 'ocr') return out(ocr(req));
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
  return readPlain('Members').map(r => ({ email: String(r.email).trim().toLowerCase(), name: String(r.name || ''), role: r.role === 'owner' ? 'owner' : 'partner', active: r.active === true || /^(true|yes|1)$/i.test(String(r.active)), share: Number(r.share) || 0 }));
}

/* ---------------- sync: push changes, then pull everything newer than `since` ---------------- */
function sync(req, me) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw fail('The other phone is syncing. Trying again shortly.', 'busy');
  try {
    const ss = book(), device = String(req.device || '').slice(0, 20), results = [], cache = {};
    const touched = {};   // invoices / quotes whose lines or payments changed
    (Array.isArray(req.changes) ? req.changes.slice(0, 500) : []).forEach(c => {
      try { results.push(applyChange(ss, cache, c, me, device)); docOf(c, touched); }
      catch (err) { results.push({ id: c && c.row && c.row.id, error: String(err.message || err) }); }
    });
    Object.keys(touched).forEach(id => { try { refreshDoc(ss, cache, id); } catch (x) {} });
    const now = new Date().toISOString(), since = String(req.since || ''), rows = [];
    WRITABLE.forEach(t => readTable(ss, t, cache).list.forEach(r => { if (!since || String(r.syncedAt) > since) rows.push({ table: t, row: r }); }));
    return { ok: true, now: now, results: results, rows: rows, settings: settings(), members: members().filter(m => m.active).map(m => ({ email: m.email, name: m.name, role: m.role, share: m.share })), me: { email: me.email, role: me.role }, v: VERSION };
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
  // invoice lines are part of editing an invoice, not entries of their own
  if (inc.deletedAt && !(old && old.deletedAt) && table !== 'InvoiceLines') canDelete(me, old);
  if (!inc.deletedAt && old && old.deletedAt && me.role !== 'owner' && old.updatedBy !== me.email) throw new Error('Only the owner or the person who deleted it can restore this');
  // the server, not the device, decides who made the row and when
  inc.createdAt = old ? old.createdAt : (inc.createdAt || now);
  inc.createdBy = old ? old.createdBy : me.email;
  inc.updatedBy = me.email;
  const mode = settings().approvalMode || 'overBudget';
  inc.status = statusFor(mode, me, table, inc, old, () => overBudget(readTable(ss, 'Targets', cache).list, readTable(ss, 'Transactions', cache).list, readTable(ss, 'Bills', cache).list, table, inc));
  if (!old && (table === 'Invoices' || table === 'Quotes') && !inc.number) inc.number = nextNumber(table);
  if (old && (table === 'Invoices' || table === 'Quotes')) inc.number = old.number;   // numbers never change once given
  inc.syncedAt = now;
  const vals = cols(table).map(k => inc[k] === undefined || inc[k] === null ? '' : inc[k]);
  const sh = ss.getSheetByName(table);
  if (old) sh.getRange(T.rowNo[inc.id], 1, 1, vals.length).setValues([vals]);
  else { sh.appendRow(vals); T.rowNo[inc.id] = sh.getLastRow(); T.list.push(inc); }
  if (old) T.list[T.list.indexOf(old)] = inc;
  T.byId[inc.id] = inc;
  if (table === 'Transactions' && inc.fileId && !inc.deletedAt) { try { fileReceipt(inc); } catch (x) {} }
  const action = !old ? 'create' : inc.deletedAt && !old.deletedAt ? 'delete' : !inc.deletedAt && old.deletedAt ? 'restore' : reminded(old, inc) ? 'reminder' : 'update';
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

/* ---------------- approvals ---------------- */
// approvalMode: off · overBudget (default: a partner's over-budget spend needs the owner's OK) · partnerNeedsOwner · eachOther
const MONEY_TABLES = ['Transactions', 'Bills'];
const MONEY_FIELDS = ['kind', 'amount', 'total', 'date', 'billDate', 'categoryId', 'accountId', 'toAccountId'];
function statusFor(mode, me, table, inc, old, over) {
  if (MONEY_TABLES.indexOf(table) < 0 || inc.deletedAt) return old ? old.status || 'approved' : 'approved';
  if (old && !MONEY_FIELDS.some(k => String(old[k]) !== String(inc[k]))) return old.status || 'approved';   // a note or a file is not a new spend
  const needs = mode === 'off' ? false : mode === 'eachOther' ? true : me.role !== 'owner' && (mode === 'partnerNeedsOwner' || over());
  return needs ? 'pending' : 'approved';
}
const canApprove = (mode, me, row) => mode === 'eachOther' ? row.createdBy !== me.email : me.role === 'owner';
// true when this expense or bill takes its category, or the whole business, over the month's budget
function overBudget(targets, txs, bills, table, inc) {
  const exp = table === 'Bills' ? inc.docStatus !== 'void' : inc.kind === 'expense' && !inc.billId;
  if (!exp) return false;
  const month = String(table === 'Bills' ? inc.billDate : inc.date).slice(0, 7), c = v => Math.round((Number(v) || 0) * 100), on = r => !r.deletedAt && r.status !== 'rejected' && r.id !== inc.id;
  const lim = cat => targets.filter(t => !t.deletedAt && t.type === 'limit' && t.month === month && String(t.categoryId || '') === cat).reduce((a, t) => a + c(t.amount), 0);
  const spent = cat => txs.filter(t => on(t) && t.kind === 'expense' && !t.billId && String(t.date).slice(0, 7) === month && (!cat || t.categoryId === cat)).reduce((a, t) => a + c(t.amount), 0)
    + bills.filter(b => on(b) && b.docStatus !== 'void' && String(b.billDate).slice(0, 7) === month && (!cat || b.categoryId === cat)).reduce((a, b) => a + c(b.total), 0);
  const amt = c(table === 'Bills' ? inc.total : inc.amount);
  return [String(inc.categoryId || ''), ''].some((cat, i) => (i === 1 || cat) && lim(cat) > 0 && spent(cat) + amt > lim(cat));
}
// Approve, reject, or ask a question about an entry that is waiting for OK
function decide(req, me) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) throw fail('Busy, try again', 'busy');
  try {
    const ss = book(), cache = {}, table = req.table;
    if (MONEY_TABLES.indexOf(table) < 0) throw new Error('Nothing to approve there');
    const T = readTable(ss, table, cache), r = T.byId[req.id], d = req.decision, text = String(req.text || '').trim().slice(0, 300);
    if (!r) throw new Error('Not synced yet: sync, then try again');
    if (d !== 'ask' && !canApprove(settings().approvalMode || 'overBudget', me, r)) throw new Error('You cannot approve your own entry');
    if (r.status !== 'pending') throw new Error('This was already decided');
    if (d === 'reject' && !text) throw new Error('Say why it is rejected');
    if (d === 'ask' && !text) throw new Error('Type the question');
    const before = Object.assign({}, r), now = new Date().toISOString(), who = me.name || me.email;
    if (d === 'approve') r.status = 'approved';
    else if (d === 'reject') { r.status = 'rejected'; r.note = ('Rejected by ' + who + ': ' + text + (r.note ? ' · ' + r.note : '')).slice(0, 2000); }
    else if (d === 'ask') r.note = ('Question from ' + who + ': ' + text + (r.note ? ' · ' + r.note : '')).slice(0, 2000);
    else throw new Error('Unknown decision');
    Object.assign(r, { updatedAt: now, updatedBy: me.email, syncedAt: now });
    writeRow(ss, table, T, r);
    if (r.billId) refreshDoc(ss, cache, r.billId);
    log(ss, me, String(req.device || ''), d === 'ask' ? 'question' : d, table, r.id, { approve: 'Approved ', reject: 'Rejected ', ask: 'Asked about ' }[d] + summary('create', table, r).replace(/^Added /, '') + (text ? ': ' + text : ''), before, r);
    return { ok: true, row: r };
  } finally { lock.releaseLock(); }
}
const reminded = (old, inc) => String(old.reminderCount || '') !== String(inc.reminderCount || '') && TABLES.Invoices.every(k => k === 'reminderCount' || k === 'lastReminderAt' || String(old[k]) === String(inc[k]));
// The newest 400 log lines, without the before/after copies
function readLog(req) {
  const sh = book().getSheetByName('Log'), last = sh.getLastRow(); if (last < 2) return { ok: true, log: [] };
  const n = Math.min(400, last - 1), v = sh.getRange(last - n + 1, 1, n, 7).getValues();
  return { ok: true, log: v.reverse().map(r => ({ at: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), email: r[1], device: r[2], action: r[3], table: r[4], recordId: r[5], summary: r[6] })) };
}
// Daily: rows deleted more than 30 days ago are removed for good, with their Drive files
function purgeDeleted() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) return 'busy';
  try {
    const ss = book(), cut = new Date(Date.now() - 30 * 864e5).toISOString(); let n = 0;
    WRITABLE.forEach(t => {
      const T = readTable(ss, t, {}), gone = T.list.filter(r => r.deletedAt && String(r.deletedAt) < cut);
      gone.sort((a, b) => T.rowNo[b.id] - T.rowNo[a.id]).forEach(r => {
        [r.fileId, r.pdfFileId].filter(Boolean).forEach(f => { try { DriveApp.getFileById(f).setTrashed(true); } catch (x) {} });
        ss.getSheetByName(t).deleteRow(T.rowNo[r.id]); n++;
      });
    });
    if (n) log(ss, { email: 'server' }, 'server', 'purge', '', '', 'Removed ' + n + ' entries deleted over 30 days ago', null, null);
    return 'Purged ' + n;
  } finally { lock.releaseLock(); }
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
  ['date', 'issueDate', 'dueDate', 'billDate', 'nextDate', 'endDate', 'validUntil', 'purchaseDate', 'disposalDate', 'startDate'].forEach(k => { if (o[k] && !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) throw new Error(k + ' must be YYYY-MM-DD'); });
  if (table === 'Targets' && !/^\d{4}-\d{2}$/.test(o.month)) throw new Error('month must be YYYY-MM');
  return o;
}

function summary(action, table, r, old) {
  const what = table === 'Transactions' ? (r.kind || 'entry') + ' ' + (r.shop || '') + ' RM ' + Number(r.amount || 0).toFixed(2) : table.replace(/s$/, '') + ' ' + (r.name || r.number || r.id);
  if (action === 'reminder') return 'Reminder sent for ' + what.trim() + ' (no. ' + r.reminderCount + ')';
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
  const bill = req.kind === 'bill', name = bill ? billName(req.date, req.shop, ext) : receiptName(req.date, req.shop, req.amount, ext);
  const blob = Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, name);
  const f = monthFolder(bill ? 'Bills' : 'Receipts', req.date).createFile(blob);
  f.setDescription('Uploaded by ' + me.email);
  return { fileId: f.getId(), url: f.getUrl() };
}
function receiptName(date, shop, amount, ext) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const s = String(shop || 'Receipt').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '') .slice(0, 40) || 'Receipt';
  return d + '_' + s + '_' + (Number(amount) || 0).toFixed(2) + '.' + ext;
}
// BILL_SupplierY_2026-12-12.pdf
function billName(date, shop, ext) { return 'BILL_' + receiptName(date, shop, 0, ext).replace(/^(\d{4}-\d{2}-\d{2})_(.*)_0\.00(\.\w+)$/, '$2_$1$3'); }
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

/* ---------------- sales documents ---------------- */
// Which invoice or quote a change belongs to, so its totals are worked out again on the server
function docOf(c, touched) {
  const r = c.row || {};
  if (c.table === 'Invoices' || c.table === 'Quotes') touched[r.id] = 1;
  if (c.table === 'InvoiceLines' && r.invoiceId) touched[r.invoiceId] = 1;
  if (c.table === 'Transactions' && r.invoiceId) touched[r.invoiceId] = 1;
  if (c.table === 'Bills') touched[r.id] = 1;
  if (c.table === 'Transactions' && r.billId) touched[r.billId] = 1;
}
// Totals and status come from the lines and payments, never from what a phone sent,
// so two phones recording payments offline still add up.
function docState(doc, lines, payments, isQuote) {
  const c = v => Math.round((Number(v) || 0) * 100);
  const sub = lines.reduce((s, l) => s + c(l.amount), 0), total = Math.max(0, sub - c(doc.discount)), paid = payments.reduce((s, t) => s + c(t.amount), 0);
  const o = { subtotal: sub / 100, total: total / 100 };
  if (isQuote) return o;
  o.paid = paid / 100;
  o.docStatus = doc.docStatus === 'draft' || doc.docStatus === 'void' ? doc.docStatus : total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partPaid' : 'sent';
  return o;
}
// A bill has no lines: its total is typed in; paid and status come from its payments
function billState(bill, payments) {
  const c = v => Math.round((Number(v) || 0) * 100), total = c(bill.total), paid = payments.reduce((s, t) => s + c(t.amount), 0);
  return { paid: paid / 100, docStatus: bill.docStatus === 'void' ? 'void' : total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partPaid' : 'open' };
}
function refreshDoc(ss, cache, id) {
  const liveRow = r => !r.deletedAt && r.status !== 'rejected';
  const B = readTable(ss, 'Bills', cache), bill = B.byId[id];
  if (bill) {
    const st = billState(bill, readTable(ss, 'Transactions', cache).list.filter(t => t.billId === id && t.kind === 'expense' && liveRow(t)));
    if (Object.keys(st).some(k => String(bill[k]) !== String(st[k]))) writeRow(ss, 'Bills', B, Object.assign(bill, st, { syncedAt: new Date().toISOString() }));
    return;
  }
  const table = readTable(ss, 'Invoices', cache).byId[id] ? 'Invoices' : readTable(ss, 'Quotes', cache).byId[id] ? 'Quotes' : null;
  if (!table) return;
  const T = readTable(ss, table, cache), doc = T.byId[id];
  const lines = readTable(ss, 'InvoiceLines', cache).list.filter(l => l.invoiceId === id && liveRow(l));
  const pays = table === 'Invoices' ? readTable(ss, 'Transactions', cache).list.filter(t => t.invoiceId === id && t.kind === 'income' && liveRow(t)) : [];
  const st = docState(doc, lines, pays, table === 'Quotes');
  if (Object.keys(st).every(k => String(doc[k]) === String(st[k]))) return;
  writeRow(ss, table, T, Object.assign(doc, st, { syncedAt: new Date().toISOString() }));
}
function writeRow(ss, table, T, r) {
  const vals = cols(table).map(k => r[k] === undefined || r[k] === null ? '' : r[k]), sh = ss.getSheetByName(table);
  if (T.rowNo[r.id]) sh.getRange(T.rowNo[r.id], 1, 1, vals.length).setValues([vals]);
  else { sh.appendRow(vals); T.rowNo[r.id] = sh.getLastRow(); T.list.push(r); T.byId[r.id] = r; }
}
function nextNumber(table) {
  const s = settings(), inv = table === 'Invoices', key = inv ? 'nextInvoiceNo' : 'nextQuoteNo', n = +s[key] || 1;
  setSetting(key, n + 1);
  return (s[inv ? 'invoicePrefix' : 'quotePrefix'] || (inv ? 'INV-' : 'QUO-')) + String(n).padStart(4, '0');
}
function settings() { const o = {}; readPlain('Settings').forEach(r => o[r.key] = r.value); return o; }
function setSetting(key, value) {
  const sh = book().getSheetByName('Settings'), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (v[i][0] === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  sh.appendRow([key, value]);
}
function saveSettings(req, me) {
  if (me.role !== 'owner') throw new Error('Only the owner can change the business profile');
  const lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) throw fail('Busy, try again', 'busy');
  try {
    const before = settings(), changed = [];
    PROFILE.forEach(k => { if (req.values && k in req.values) { const v = String(req.values[k] == null ? '' : req.values[k]).slice(0, 1000); if (String(before[k] || '') !== v) { setSetting(k, v); changed.push(k); } } });
    if (changed.length) log(book(), me, String(req.device || ''), 'update', 'Settings', '', 'Edited business profile: ' + changed.join(', '), before, settings());
    return { ok: true, settings: settings() };
  } finally { lock.releaseLock(); }
}

// Invoice or quote as a PDF in Business/Invoices/YYYY-MM/, e.g. INV-0015_CustomerC.pdf
function invoicePdf(req, me) {
  const ss = book(), cache = {}, isQ = !!readTable(ss, 'Quotes', cache).byId[req.id], table = isQ ? 'Quotes' : 'Invoices';
  const T = readTable(ss, table, cache), d = T.byId[req.id];
  if (!d) throw new Error('Not synced yet: sync, then try the PDF again');
  const s = settings(), cu = readTable(ss, 'Customers', cache).byId[d.customerId] || {};
  const lines = readTable(ss, 'InvoiceLines', cache).list.filter(l => l.invoiceId === d.id && !l.deletedAt);
  const pays = isQ ? [] : readTable(ss, 'Transactions', cache).list.filter(t => t.invoiceId === d.id && t.kind === 'income' && !t.deletedAt);
  const blob = Utilities.newBlob(docHtml(d, s, cu, lines, pays, isQ), 'text/html', 'x.html').getAs('application/pdf')
    .setName((d.number || 'DRAFT') + '_' + String(cu.name || 'Customer').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 40) + '.pdf');
  if (d.pdfFileId) { try { DriveApp.getFileById(d.pdfFileId).setTrashed(true); } catch (x) {} }
  const f = monthFolder('Invoices', d.issueDate).createFile(blob);
  // shortcut: link sharing is set when asked (WhatsApp send); a Workspace admin policy may refuse it
  if (req.share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (x) {} }
  if (!isQ) {
    d.pdfFileId = f.getId(); d.syncedAt = new Date().toISOString();
    ss.getSheetByName(table).getRange(T.rowNo[d.id], 1, 1, cols(table).length).setValues([cols(table).map(k => d[k] === undefined || d[k] === null ? '' : d[k])]);
  }
  log(ss, me, String(req.device || ''), 'pdf', table, d.id, 'Made PDF of ' + d.number, null, null);
  return { fileId: f.getId(), url: f.getUrl() };
}
function docHtml(d, s, cu, lines, pays, isQ) {
  const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const m = v => 'RM ' + (Number(v) || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dt = v => v ? Utilities.formatDate(new Date(v + 'T00:00:00'), TZ, 'd MMM yyyy') : '';
  const paid = pays.reduce((a, t) => a + (Number(t.amount) || 0), 0), due = Math.max(0, (Number(d.total) || 0) - paid);
  const nl = v => e(v).replace(/\n/g, '<br>');
  return '<html><body style="font-family:Arial,sans-serif;font-size:11pt;color:#111;margin:30px">' +
    '<table width="100%"><tr><td valign="top"><b style="font-size:16pt">' + e(s.businessName) + '</b><br>' + (s.ssmNo ? 'Reg. no: ' + e(s.ssmNo) + '<br>' : '') + nl(s.address) +
    (s.phone ? '<br>' + e(s.phone) : '') + (s.email ? '<br>' + e(s.email) : '') + (s.tin ? '<br>TIN: ' + e(s.tin) : '') + (s.sstNo ? '<br>SST no: ' + e(s.sstNo) : '') + '</td>' +
    '<td valign="top" align="right"><b style="font-size:20pt">' + (isQ ? 'QUOTATION' : 'INVOICE') + '</b><br>' + e(d.number || 'DRAFT') +
    '<br>Date: ' + dt(d.issueDate) + (isQ ? '<br>Valid until: ' + dt(d.validUntil) : '<br>Due: ' + dt(d.dueDate)) + '</td></tr></table>' +
    '<p><b>Bill to</b><br>' + e(cu.name) + '<br>' + nl(cu.address) + (cu.tin ? '<br>TIN: ' + e(cu.tin) : '') + (cu.regNo ? '<br>Reg. no: ' + e(cu.regNo) : '') + '</p>' +
    '<table width="100%" cellpadding="6" style="border-collapse:collapse"><tr style="background:#eee"><th align="left">Description</th><th align="right">Qty</th><th align="right">Unit price</th><th align="right">Amount</th></tr>' +
    lines.map(l => '<tr style="border-bottom:1px solid #ddd"><td>' + e(l.description) + '</td><td align="right">' + e(l.qty) + '</td><td align="right">' + m(l.unitPrice) + '</td><td align="right">' + m(l.amount) + '</td></tr>').join('') +
    '<tr><td colspan="3" align="right">Subtotal</td><td align="right">' + m(d.subtotal) + '</td></tr>' +
    (Number(d.discount) ? '<tr><td colspan="3" align="right">Discount</td><td align="right">-' + m(d.discount) + '</td></tr>' : '') +
    '<tr><td colspan="3" align="right"><b>Total</b></td><td align="right"><b>' + m(d.total) + '</b></td></tr>' +
    (isQ ? '' : (paid ? '<tr><td colspan="3" align="right">Paid</td><td align="right">-' + m(paid) + '</td></tr>' : '') + '<tr><td colspan="3" align="right"><b>Balance due</b></td><td align="right"><b>' + m(due) + '</b></td></tr>') +
    '</table>' + (s.bankDetails && !isQ ? '<p><b>Payment details</b><br>' + nl(s.bankDetails) + '</p>' : '') + (s.invoiceNote ? '<p>' + nl(s.invoiceNote) + '</p>' : '') +
    '<p style="color:#777;font-size:9pt">' + (s.sstNo ? '' : 'Not registered for SST. ') + 'Computer-generated document; no signature required.</p></body></html>';
}

/* ---------------- recurring: posted every morning by a time trigger ---------------- */
function addPeriod(date, freq, anchor) {
  const [y, m, d] = date.split('-').map(Number);
  if (freq === 'weekly') return new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10);
  const add = freq === 'yearly' ? 12 : freq === 'quarterly' ? 3 : 1, t = new Date(Date.UTC(y, m - 1 + add, 1));
  const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(anchor || d, dim))).toISOString().slice(0, 10);
}
// Posts every recurring entry whose next date has come, then moves its next date on.
// The posted row's id is <recurring id>_<date>, so a second run on the same day posts nothing twice.
function postRecurring() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) return 'busy';
  try {
    const ss = book(), cache = {}, today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), now = new Date().toISOString(), sys = { email: 'recurring', role: 'owner' };
    const R = readTable(ss, 'Recurring', cache), Tx = readTable(ss, 'Transactions', cache);
    let posted = 0;
    R.list.forEach(r => {
      if (r.deletedAt || r.status === 'rejected' || !r.nextDate || !(r.kind === 'expense' || r.kind === 'income')) return;
      let next = r.nextDate, guard = 0;
      while (next <= today && (!r.endDate || next <= r.endDate) && guard++ < 60) {
        const id = r.id + '_' + next;
        if (!Tx.byId[id]) {
          const row = { id: id, createdAt: now, createdBy: 'recurring', updatedAt: now, updatedBy: 'recurring', deletedAt: '', status: 'approved', syncedAt: now,
            date: next, kind: r.kind, amount: r.amount, accountId: r.accountId, categoryId: r.categoryId, shop: r.name, note: 'Recurring', recurringId: r.id };
          writeRow(ss, 'Transactions', Tx, row);
          log(ss, sys, 'server', 'create', 'Transactions', id, 'Posted recurring ' + r.name + ' RM ' + Number(r.amount || 0).toFixed(2) + ' for ' + next, null, row);
          posted++;
        }
        next = addPeriod(next, r.frequency, +r.anchorDay);
      }
      if (next !== r.nextDate) writeRow(ss, 'Recurring', R, Object.assign(r, { nextDate: next, syncedAt: now }));
    });
    return 'Posted ' + posted;
  } finally { lock.releaseLock(); }
}
function installTriggers() {
  const want = { postRecurring: 6, purgeDeleted: 3, dailyDigest: 8 };
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() in want).forEach(t => ScriptApp.deleteTrigger(t));
  Object.keys(want).forEach(f => ScriptApp.newTrigger(f).timeBased().everyDays(1).atHour(want[f]).inTimezone(TZ).create());
}

/* ---------------- morning email digest (Settings: digestEmail = on) ---------------- */
// The lines of the digest; empty when there is nothing to report, and then no email is sent
function digestLines(d, today) {
  const c = v => Math.round((Number(v) || 0) * 100), rm = cents => 'RM ' + (cents / 100).toFixed(2), on = r => !r.deletedAt && (r.status || 'approved') === 'approved';
  const soon = new Date(Date.parse(today + 'T00:00:00Z') + 3 * 864e5).toISOString().slice(0, 10), L = [];
  d.invoices.filter(i => on(i) && ['sent', 'partPaid'].indexOf(i.docStatus) >= 0 && i.dueDate && i.dueDate < today)
    .forEach(i => L.push('Overdue invoice ' + i.number + ' · ' + ((d.customers[i.customerId] || {}).name || '') + ' · ' + rm(c(i.total) - c(i.paid)) + ' · due ' + i.dueDate));
  d.bills.filter(b => on(b) && ['open', 'partPaid'].indexOf(b.docStatus) >= 0 && b.dueDate && b.dueDate <= soon)
    .forEach(b => L.push((b.dueDate < today ? 'Overdue bill ' : 'Bill due ') + ((d.suppliers[b.supplierId] || {}).name || '') + ' · ' + rm(c(b.total) - c(b.paid)) + ' · due ' + b.dueDate));
  const w = d.txs.filter(t => !t.deletedAt && t.status === 'pending').length + d.bills.filter(b => !b.deletedAt && b.status === 'pending').length;
  if (w) L.push(w + ' entr' + (w === 1 ? 'y is' : 'ies are') + ' waiting for OK');
  return L;
}
function dailyDigest() {
  const s = settings(); if (s.digestEmail !== 'on') return 'off';
  const ss = book(), cache = {}, byId = t => readTable(ss, t, cache).byId, today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const L = digestLines({ invoices: readTable(ss, 'Invoices', cache).list, bills: readTable(ss, 'Bills', cache).list, txs: readTable(ss, 'Transactions', cache).list, customers: byId('Customers'), suppliers: byId('Suppliers') }, today);
  if (!L.length) return 'nothing';
  const to = members().filter(m => m.active).map(m => m.email).join(',');
  MailApp.sendEmail(to, (s.businessName || 'Business') + ': ' + L.length + ' thing' + (L.length === 1 ? '' : 's') + ' need you today', L.map(x => '• ' + x).join('\n') + '\n\nOpen the app to act on them.');
  return 'sent';
}

/* ---------------- receipt reading: Drive OCR, then parse ---------------- */
// Needs the Drive API advanced service (Apps Script editor → Services → + → Drive API).
// Nothing is saved: the fields go back to the phone with an "Auto" tag for the person to check.
function ocr(req) {
  if (!/^image\/(jpeg|png|webp)$/.test(req.mime || '')) return { ok: true, fields: {} };
  if (typeof Drive === 'undefined') throw new Error('Receipt reading is off: add the Drive API service in Apps Script');
  const blob = Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, 'ocr.jpg');
  const f = Drive.Files.create ? Drive.Files.create({ name: 'ocr-tmp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'en' })
    : Drive.Files.insert({ title: 'ocr-tmp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocr: true, ocrLanguage: 'en' });   // Drive API v2
  try { return { ok: true, fields: parseReceipt(DocumentApp.openById(f.id).getBody().getText()) }; }
  finally { try { DriveApp.getFileById(f.id).setTrashed(true); } catch (x) {} }
}
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, ogo: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dis: 12 };
function parseReceipt(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean), o = {};
  const nums = l => (l.match(/\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2}/g) || []).map(x => Number(x.replace(/,/g, '')));
  const tot = lines.filter(l => /(grand\s*total|total|jumlah|amaun|\bnet\b)/i.test(l) && !/(sub\s*-?\s*total|rounding|pembundaran|change|baki|tax|cukai|sst|gst|qty|item)/i.test(l));
  const amounts = tot.map(l => nums(l).pop()).filter(v => v > 0);
  if (amounts.length) o.amount = Math.max.apply(null, amounts);
  for (const l of lines) {
    let m = l.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/), y, mo, d;
    if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; }
    else if ((m = l.match(/\b(\d{1,2})[\s\-]([A-Za-z]{3})[A-Za-z]*[\s\-,]+(\d{2,4})\b/)) && MON[m[2].toLowerCase()]) { d = +m[1]; mo = MON[m[2].toLowerCase()]; y = +m[3]; }
    else continue;
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y < 2100) { o.date = y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0'); break; }
  }
  o.shop = lines.slice(0, 6).find(l => /[A-Za-z]{3}/.test(l) && !/^(tax\s*invoice|invoice|receipt|resit|official|cash\s*bill)/i.test(l) && !/\b(jalan|jln|lorong|taman|no\.?\s*\d)/i.test(l) && !/^[\d\s\-\/.:()]+$/.test(l) && !/(sdn\.?\s*bhd\.?\s*\()/i.test(l) && !/^(gst|sst|reg|tel|phone)/i.test(l));
  if (o.shop) o.shop = o.shop.slice(0, 60); else delete o.shop;
  return o;
}
function testParseReceipt() {
  const a = (c, m) => { if (!c) throw new Error('FAIL: ' + m); };
  let r = parseReceipt('TAX INVOICE\nKEDAI RUNCIT AH SENG\nNo 12, Jalan Besar\n03/12/2026 14:22\nMilo 1kg   18.90\nSUBTOTAL 37.80\nROUNDING -0.00\nTOTAL 37.80\nCASH 50.00\nCHANGE 12.20');
  a(r.amount === 37.8 && r.date === '2026-12-03' && r.shop === 'KEDAI RUNCIT AH SENG', 'receipt 1 ' + JSON.stringify(r));
  r = parseReceipt('Petronas Jalan Ampang\nPETRONAS DAGANGAN BHD\n05-11-26\nRON95 30.00L\nJUMLAH RM 1,234.50\nBAKI 0.00');
  a(r.amount === 1234.5 && r.date === '2026-11-05' && r.shop === 'PETRONAS DAGANGAN BHD', 'receipt 2 ' + JSON.stringify(r));
  r = parseReceipt('Cafe Kopi Kita\n7 Dec 2026\nLatte 12.00\nSub-total 24.00\nSST 6% 1.44\nGrand Total 25.44');
  a(r.amount === 25.44 && r.date === '2026-12-07' && r.shop === 'Cafe Kopi Kita', 'receipt 3 ' + JSON.stringify(r));
  a(!parseReceipt('blurry ###').amount && !parseReceipt('').date, 'bad photo leaves fields blank');
  return 'Receipt tests passed';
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
  const have = settings();   // keys added in later phases, without touching ones already set
  if (have.approvalMode === 'partnerNeedsOwner' && !('framework' in have)) setSetting('approvalMode', 'overBudget');   // the rule you chose: only over-budget spend needs OK
  [['quotePrefix', 'QUO-'], ['nextQuoteNo', 1], ['businessType', 'sole'], ['fyEnd', '12-31'], ['framework', 'mpers'], ['eclRates', '0,1,5,20,50'], ['transitionDate', '']].forEach(r => { if (!(r[0] in have)) st.appendRow(r); });
  const m = ss.getSheetByName('Members');
  if (m.getLastRow() < 2) m.appendRow([Session.getEffectiveUser().getEmail(), 'Owner', 'owner', true]);
  ['Receipts', 'Invoices', 'Bills', 'Branding'].forEach(n => { const r = DriveApp.getFolderById(prop('ROOT_FOLDER_ID')); if (!r.getFoldersByName(n).hasNext()) r.createFolder(n); });
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { muteHttpExceptions: true });   // asks for the "connect to an external service" permission now
  DocumentApp.getActiveDocument; MailApp.getRemainingDailyQuota();   // asks for the Docs (receipt reading) and email permissions now
  installTriggers();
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
  const inv = { discount: 10, docStatus: 'sent' }, L = [{ amount: 100.1 }, { amount: 0.2 }];
  let st = docState(inv, L, [], false);
  a(st.subtotal === 100.3 && st.total === 90.3 && st.docStatus === 'sent', 'invoice totals in cents');
  st = docState(inv, L, [{ amount: 40 }], false); a(st.paid === 40 && st.docStatus === 'partPaid', 'part paid');
  st = docState(inv, L, [{ amount: 40 }, { amount: 50.3 }], false); a(st.docStatus === 'paid', 'two payments settle it');
  a(docState({ docStatus: 'draft' }, L, [], false).docStatus === 'draft', 'draft stays draft');
  a(docState({ docStatus: 'void' }, L, [{ amount: 5 }], false).docStatus === 'void', 'void stays void');
  a(billName('2026-12-12', 'Supplier Y', 'pdf') === 'BILL_SupplierY_2026-12-12.pdf', 'bill file name');
  a(addPeriod('2026-01-31', 'monthly', 31) === '2026-02-28' && addPeriod('2026-02-28', 'monthly', 31) === '2026-03-31', 'month end kept');
  a(addPeriod('2026-12-15', 'monthly') === '2027-01-15' && addPeriod('2026-12-29', 'weekly') === '2027-01-05' && addPeriod('2024-02-29', 'yearly', 29) === '2025-02-28', 'periods');
  a(billState({ total: 100 }, [{ amount: 60 }]).docStatus === 'partPaid' && billState({ total: 100 }, [{ amount: 60 }, { amount: 40 }]).docStatus === 'paid' && billState({ total: 100 }, []).docStatus === 'open', 'bill status');
  const own = { email: 'o@x', role: 'owner' }, par = { email: 'w@x', role: 'partner' }, yes = () => true, no = () => false;
  a(statusFor('overBudget', par, 'Transactions', { kind: 'expense', amount: 5 }, null, yes) === 'pending' && statusFor('overBudget', par, 'Transactions', { amount: 5 }, null, no) === 'approved', 'partner over budget waits');
  a(statusFor('overBudget', own, 'Transactions', { amount: 5 }, null, yes) === 'approved' && statusFor('off', par, 'Bills', {}, null, yes) === 'approved', 'owner and off mode pass');
  a(statusFor('partnerNeedsOwner', par, 'Bills', { total: 1 }, null, no) === 'pending' && statusFor('eachOther', own, 'Transactions', { amount: 1 }, null, no) === 'pending', 'other modes');
  a(statusFor('partnerNeedsOwner', par, 'Transactions', { amount: 1, note: 'x' }, { amount: 1, status: 'approved' }, no) === 'approved', 'note edit keeps status');
  a(statusFor('partnerNeedsOwner', par, 'Customers', {}, null, no) === 'approved', 'lists need no OK');
  a(canApprove('eachOther', own, { createdBy: 'o@x' }) === false && canApprove('overBudget', par, {}) === false && canApprove('overBudget', own, {}) === true, 'who approves');
  const TG = [{ type: 'limit', month: '2026-12', categoryId: 'rent', amount: 100 }, { type: 'limit', month: '2026-12', categoryId: '', amount: 500 }];
  const TX = [{ id: 't1', kind: 'expense', amount: 60, date: '2026-12-01', categoryId: 'rent' }, { id: 't2', kind: 'expense', amount: 60, date: '2026-12-01', categoryId: 'rent', status: 'rejected' }];
  a(!overBudget(TG, TX, [], 'Transactions', { id: 'n', kind: 'expense', amount: 40, date: '2026-12-09', categoryId: 'rent' }), 'exactly at budget is fine');
  a(overBudget(TG, TX, [], 'Transactions', { id: 'n', kind: 'expense', amount: 40.01, date: '2026-12-09', categoryId: 'rent' }), 'one sen over');
  a(overBudget(TG, TX, [], 'Bills', { id: 'n', total: 441, billDate: '2026-12-09', categoryId: 'food' }) && !overBudget(TG, TX, [], 'Transactions', { id: 'n', kind: 'expense', amount: 999, date: '2027-01-01' }), 'overall cap; no budget no limit');
  a(!overBudget(TG, TX, [], 'Transactions', { id: 't1', kind: 'expense', amount: 100, date: '2026-12-01', categoryId: 'rent' }), 'editing itself is not counted twice');
  const DG = digestLines({ invoices: [{ number: 'INV-1', customerId: 'c', docStatus: 'sent', total: 100, paid: 40, dueDate: '2026-12-01' }, { number: 'INV-2', docStatus: 'paid', total: 5, dueDate: '2026-12-01' }],
    bills: [{ supplierId: 's', docStatus: 'open', total: 50, dueDate: '2026-12-12' }, { docStatus: 'open', total: 9, dueDate: '2026-12-30' }], txs: [{ status: 'pending' }], customers: { c: { name: 'Cust' } }, suppliers: { s: { name: 'Sup' } } }, '2026-12-09');
  a(DG.length === 3 && /INV-1 · Cust · RM 60.00/.test(DG[0]) && /Bill due Sup/.test(DG[1]) && /1 entry is waiting/.test(DG[2]), 'digest ' + DG.join(' | '));
  a(digestLines({ invoices: [], bills: [], txs: [], customers: {}, suppliers: {} }, '2026-12-09').length === 0, 'no digest when nothing due');
  testParseReceipt();
  return 'All core tests passed';
}
