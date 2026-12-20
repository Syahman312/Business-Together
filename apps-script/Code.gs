// BUSINESS TRACKER — Apps Script backend (phase 1: core).
// Phase 2 adds sales: customers, items, invoices, quotations, payments, invoice PDFs.
// Phase 3 adds suppliers, bills, recurring entries (posted by a daily trigger) and budgets.
// Phase 4 adds approvals, the activity log screen, restore and a 30-day purge of deleted rows.
// Phase 5 adds fixed assets, leases (MFRS), doubtful invoices and partner shares for the reports.
// Phase 6 adds WhatsApp reminders, the morning email digest and receipt reading (OCR).
// Phase 7 adds month-end close and locking, sales goals, the tax set-aside and tax helper (in the app).
// Phase 8 adds the Ledger link, the Dashboard summary, customer statements (PDF).
// Queue link: finished orders from the Queue booking app come in as paid invoices.
// Setup steps are in README.md. Script Properties needed: SHEET_ID, ROOT_FOLDER_ID, OAUTH_CLIENT_ID (SUMMARY_KEY comes in phase 8).
const VERSION = '2026-12-20.1';
const TZ = 'Asia/Kuala_Lumpur';

// Every data table gets these columns. syncedAt is set by the server on every write and is what
// devices pull by, so a phone with a wrong clock still sends and receives every change.
const COMMON = ['id', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'deletedAt', 'status', 'syncedAt'];
const TABLES = {
  Accounts: ['name', 'type', 'openingBalance', 'order', 'logo', 'loanAmount', 'loanRate', 'loanMonths', 'loanStart', 'loanMethod'],   // loan*: a loan / hire purchase schedule
  Categories: ['name', 'kind', 'parentId', 'group'],
  Transactions: ['date', 'kind', 'amount', 'accountId', 'toAccountId', 'categoryId', 'partyId', 'shop', 'note', 'fileId', 'fileUrl', 'invoiceId', 'billId', 'recurringId', 'ledgerRef', 'assetId', 'creditId', 'receiptNo', 'project', 'clearedAt'],   // creditId: a credit note used up by a 'credit' or 'refund' row
  Customers: ['name', 'phone', 'email', 'address', 'terms', 'tin', 'regNo', 'creditLimit'],
  Suppliers: ['name', 'phone', 'email', 'address', 'terms', 'tin', 'regNo'],
  Items: ['name', 'unitPrice', 'kind', 'active', 'trackStock', 'reorderLevel', 'costPrice', 'openingQty', 'taxRate'],
  Invoices: ['number', 'customerId', 'issueDate', 'dueDate', 'subtotal', 'discount', 'total', 'paid', 'docStatus', 'pdfFileId', 'lastReminderAt', 'reminderCount', 'doubtful', 'docType', 'refId', 'quoteId', 'project', 'tax', 'currency', 'fxRate', 'fxTotal', 'retention', 'retentionDue'],   // docType: '' invoice, 'deposit', 'debit' or 'credit' note; refId: the invoice a note is for
  InvoiceLines: ['invoiceId', 'itemId', 'description', 'qty', 'unitPrice', 'amount', 'taxRate', 'depositId'],   // invoiceId may also be a quote's or purchase order's id; depositId: a deposit taken off
  Quotes: ['number', 'customerId', 'issueDate', 'dueDate', 'validUntil', 'subtotal', 'discount', 'total', 'docStatus', 'convertedInvoiceId', 'tax', 'currency', 'fxRate', 'fxTotal'],
  Bills: ['number', 'supplierId', 'billDate', 'dueDate', 'total', 'paid', 'docStatus', 'fileId', 'categoryId', 'note', 'fileUrl', 'project', 'tax', 'currency', 'fxRate', 'fxTotal'],
  Recurring: ['name', 'kind', 'amount', 'accountId', 'categoryId', 'frequency', 'nextDate', 'endDate', 'anchorDay'],   // anchorDay: day of month to keep, e.g. 31 → 30 Apr, 31 May
  Targets: ['month', 'type', 'categoryId', 'amount'],
  FixedAssets: ['name', 'purchaseDate', 'cost', 'accountId', 'lifeMonths', 'residual', 'disposalDate', 'disposalAmount', 'disposalAccountId', 'note', 'caClass'],
  Leases: ['name', 'startDate', 'endDate', 'monthlyPayment', 'rate', 'accountId', 'categoryId', 'note'],   // used by the MFRS reports only
  Closes: ['month', 'checklist', 'lockedAt', 'lockedBy', 'unlockedAt', 'unlockedBy'],
  WorkLogs: ['date', 'type', 'customerId', 'project', 'hours', 'km', 'rate', 'note', 'invoiceId', 'txId'],   // type: time or trip
  StockMoves: ['date', 'itemId', 'qty', 'unitCost', 'note', 'billId'],   // stock in (+) and adjustments (±); sales come from invoice lines
  Employees: ['name', 'icNo', 'position', 'salary', 'startDate', 'endDate', 'bankAccount', 'epfNo', 'socsoNo', 'taxNo', 'over60', 'note', 'phone', 'taxCategory', 'children', 'zakat', 'empStatus', 'retireDate', 'staffNo'],
  Renewals: ['name', 'dueDate', 'repeat', 'remindDays', 'note'],   // licences, insurance, road tax… repeat: yearly or once
  Claims: ['employeeId', 'date', 'amount', 'categoryId', 'note', 'fileId', 'fileUrl', 'txId'],   // staff paid out of pocket; paid back with their salary
  Leaves: ['employeeId', 'type', 'fromDate', 'toDate', 'days', 'note'],
  PurchaseOrders: ['number', 'supplierId', 'issueDate', 'dueDate', 'total', 'docStatus', 'note', 'billId'],   // lines are InvoiceLines with invoiceId = the PO's id
  Payslips: ['employeeId', 'month', 'basic', 'allowance', 'overtime', 'deduction', 'epfEe', 'epfEr', 'socsoEe', 'socsoEr', 'eisEe', 'eisEr', 'pcb', 'net', 'paidDate', 'accountId', 'txId', 'note', 'otHours', 'zakat'],
};
const PLAIN = { Members: ['email', 'name', 'role', 'active', 'share'], Log: ['at', 'email', 'device', 'action', 'table', 'recordId', 'summary', 'before', 'after'], Settings: ['key', 'value'] };
// Tables the app may write in this phase. Later phases add to this list.
const WRITABLE = ['Accounts', 'Categories', 'Transactions', 'Customers', 'Items', 'Invoices', 'InvoiceLines', 'Quotes', 'Suppliers', 'Bills', 'Recurring', 'Targets', 'FixedAssets', 'Leases', 'Closes', 'WorkLogs', 'StockMoves', 'Employees', 'Payslips', 'Renewals', 'Claims', 'Leaves', 'PurchaseOrders'];
// Settings keys anyone signed in may read; only the owner may change them
const PROFILE = ['businessName', 'zakatNisab', 'employerNo', 'lhdnBranch', 'eaOfficer', 'eaOfficerTitle', 'businessType', 'nature', 'ssmNo', 'tin', 'msic', 'sstNo', 'address', 'phone', 'email', 'bankDetails', 'invoicePrefix', 'quotePrefix', 'defaultTerms', 'invoiceNote', 'fyEnd',
  'approvalMode', 'framework', 'eclRates', 'transitionDate', 'digestEmail', 'waTemplateFriendly', 'waTemplateFirm', 'waTemplateFinal', 'taxRate', 'mileageRate', 'hourlyRate', 'bankRules', 'sstRate', 'queueAccountId'];
const NUMBERS = ['tax', 'fxTotal', 'taxRate', 'creditLimit', 'loanAmount', 'loanRate', 'loanMonths', 'retention', 'remindDays', 'days', 'openingBalance', 'order', 'amount', 'terms', 'unitPrice', 'subtotal', 'discount', 'total', 'paid', 'qty', 'reminderCount', 'anchorDay', 'cost', 'lifeMonths', 'residual', 'disposalAmount', 'monthlyPayment', 'rate', 'hours', 'km', 'unitCost', 'reorderLevel', 'costPrice', 'openingQty', 'salary', 'basic', 'allowance', 'overtime', 'deduction', 'epfEe', 'epfEr', 'socsoEe', 'socsoEr', 'eisEe', 'eisEr', 'pcb', 'net'];
const cols = t => COMMON.concat(TABLES[t]);

/* ---------------- entry points ---------------- */
// GET ?action=summary&key=<SUMMARY_KEY>: read-only numbers for the Dashboard tile, nothing else
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action !== 'summary') return out({ ok: true, msg: 'Business Tracker is running', v: VERSION });
  const key = PropertiesService.getScriptProperties().getProperty('SUMMARY_KEY');
  if (!key || p.key !== key) return out({ error: 'Wrong key' });
  const ss = book(), cache = {}, L = t => readTable(ss, t, cache).list;
  const named = t => L(t).reduce((o, r) => (o[r.id] = String(r.name || ''), o), {}), st = settings();
  return out(summaryOf({ accounts: L('Accounts'), txs: L('Transactions'), invoices: L('Invoices'), bills: L('Bills'), targets: L('Targets'), tables: WRITABLE.map(L),
    recurring: L('Recurring'), closes: L('Closes'), customers: named('Customers'), suppliers: named('Suppliers'),
    owner: members().find(m => m.role === 'owner' && m.active) || null, taxRate: st.taxRate }, Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')));
}
// the same cash figure as the app's Home: bank and cash accounts, approved live entries only
function summaryOf(d, today) {
  const c = v => Math.round((Number(v) || 0) * 100), on = r => !r.deletedAt && (r.status || 'approved') === 'approved', m = today.slice(0, 7);
  const eff = (t, id) => { const a = c(t.amount); if (t.kind === 'transfer') return (t.accountId === id ? -a : 0) + (t.toAccountId === id ? a : 0);
    if (t.accountId !== id) return 0; return ['income', 'ownerCapital', 'assetSell'].indexOf(t.kind) >= 0 ? a : ['expense', 'ownerDraw', 'assetBuy'].indexOf(t.kind) >= 0 ? -a : 0; };
  const T = d.txs.filter(on), cash = d.accounts.filter(a => on(a) && (a.type === 'bank' || a.type === 'cash')).reduce((s, a) => s + c(a.openingBalance) + T.reduce((x, t) => x + eff(t, a.id), 0), 0);
  const open = d.invoices.filter(i => on(i) && i.docType !== 'credit' && (i.docStatus === 'sent' || i.docStatus === 'partPaid')), late = open.filter(i => i.dueDate && i.dueDate < today), owed = i => c(i.total) - c(i.paid);
  const sales = d.invoices.filter(i => on(i) && i.docStatus !== 'draft' && i.docStatus !== 'void' && String(i.issueDate).slice(0, 7) === m).reduce((s, i) => s + (i.docType === 'credit' ? -1 : 1) * c(i.total), 0)
    + T.filter(t => t.kind === 'income' && !t.invoiceId && String(t.date).slice(0, 7) === m).reduce((s, t) => s + c(t.amount), 0);
  const goal = d.targets.filter(t => !t.deletedAt && t.type === 'sales' && t.month === m).reduce((s, t) => s + c(t.amount), 0);
  const last = d.tables.reduce((a, list) => list.reduce((b, r) => String(r.syncedAt) > b ? String(r.syncedAt) : b, a), '');
  // extra numbers for the Dashboard's Business tab (all cents until the end)
  const day = n => new Date(Date.parse(today + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), soon = day(7), cut = day(30);
  const billsOpen = d.bills.filter(b => on(b) && (b.docStatus === 'open' || b.docStatus === 'partPaid')), billOwed = b => c(b.total) - c(b.paid);
  const billsSoon = billsOpen.filter(b => b.dueDate && b.dueDate <= soon), cust = d.customers || {}, supp = d.suppliers || {};
  const costs = T.filter(t => t.kind === 'expense' && !t.billId && String(t.date).slice(0, 7) === m).reduce((s, t) => s + c(t.amount), 0)
    + d.bills.filter(b => on(b) && b.docStatus !== 'void' && b.docStatus !== 'draft' && String(b.billDate).slice(0, 7) === m).reduce((s, b) => s + c(b.total), 0);
  const ev = open.map(i => ({ date: i.dueDate || today, amt: owed(i) })).concat(billsOpen.map(b => ({ date: b.dueDate || today, amt: -billOwed(b) })));
  (d.recurring || []).filter(r => !r.deletedAt).forEach(r => { let x = r.nextDate, g = 0; while (x && x <= day(90) && (!r.endDate || x <= r.endDate) && g++ < 400) { if (x >= today) ev.push({ date: x, amt: (r.kind === 'income' ? 1 : -1) * c(r.amount) }); x = addPeriod(x, r.frequency, +r.anchorDay); } });
  const at = n => ev.filter(e => (e.date < today ? today : e.date) <= day(n)).reduce((s, e) => s + e.amt, cash);
  const due = open.filter(i => i.dueDate && i.dueDate <= cut).map(i => ({ type: 'invoice', date: i.dueDate, amount: owed(i) / 100, text: String(i.number || 'Invoice') + (cust[i.customerId] ? ' · ' + cust[i.customerId] : '') }))
    .concat(billsOpen.filter(b => b.dueDate && b.dueDate <= cut).map(b => ({ type: 'bill', date: b.dueDate, amount: billOwed(b) / 100, text: 'Bill' + (supp[b.supplierId] ? ' · ' + supp[b.supplierId] : '') })))
    .sort((x, y) => x.date < y.date ? -1 : x.date > y.date ? 1 : 0).slice(0, 12);
  const locked = (d.closes || []).filter(x => !x.deletedAt && x.lockedAt && !(x.unlockedAt && String(x.unlockedAt) > String(x.lockedAt))).map(x => String(x.month)).sort();
  const prev = (([y, mo]) => mo === 1 ? (y - 1) + '-12' : y + '-' + String(mo - 1).padStart(2, '0'))(m.split('-').map(Number));
  const own = d.owner, rate = d.taxRate === '' || d.taxRate === undefined || d.taxRate === null ? null : Number(d.taxRate);
  const reserve = d.accounts.filter(a => on(a) && a.type === 'taxReserve').reduce((s, a) => s + c(a.openingBalance) + T.reduce((x, t) => x + eff(t, a.id), 0), 0);
  const net = cash + open.reduce((s, i) => s + owed(i), 0) - billsOpen.reduce((s, b) => s + billOwed(b), 0);
  const mine = t => !own || !t.partyId || String(t.partyId).toLowerCase() === own.email;
  return { cash: cash / 100, toCollect: open.reduce((s, i) => s + owed(i), 0) / 100, overdueCount: late.length, overdueAmount: late.reduce((s, i) => s + owed(i), 0) / 100,
    pendingApprovals: d.txs.concat(d.bills).filter(r => !r.deletedAt && r.status === 'pending').length, salesGoalPct: goal ? Math.round(sales / goal * 100) : null, lastSync: last,
    billsDueCount: billsSoon.length, billsDueAmount: billsSoon.reduce((s, b) => s + billOwed(b), 0) / 100, billsOwed: billsOpen.reduce((s, b) => s + billOwed(b), 0) / 100,
    month: { month: m, sales: sales / 100, costs: costs / 100, net: (sales - costs) / 100 },
    forecast: { d30: at(30) / 100, d60: at(60) / 100, d90: at(90) / 100 },
    tax: { rate: rate, reserve: reserve / 100 },
    close: { lastLocked: locked.pop() || null, prevMonth: prev },
    owner: own ? { share: own.share || null, myShare: own.share ? Math.round(net * own.share / 100) / 100 : null,
      drawingsMonth: T.filter(t => t.kind === 'ownerDraw' && mine(t) && String(t.date).slice(0, 7) === m).reduce((s, t) => s + c(t.amount), 0) / 100,
      capitalMonth: T.filter(t => t.kind === 'ownerCapital' && mine(t) && String(t.date).slice(0, 7) === m).reduce((s, t) => s + c(t.amount), 0) / 100 } : null,
    netAssets: net / 100, due: due };
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const me = auth(req.token);
    if (req.action === 'session') return out(newSession(req, me));
    if (req.action === 'logout') return out(endSession(req));
    if (req.action === 'sync') return out(sync(req, me));
    if (req.action === 'upload') return out(upload(req, me));
    if (req.action === 'settings') return out(saveSettings(req, me));
    if (req.action === 'logo') return out(saveLogo(req, me));
    if (req.action === 'receipt') return out(paymentReceipt(req, me));
    if (req.action === 'payslip') return out(payslipPdf(req, me));
    if (req.action === 'pdf') return out(invoicePdf(req, me));
    if (req.action === 'decide') return out(decide(req, me));
    if (req.action === 'log') return out(readLog(req));
    if (req.action === 'ocr') return out(ocr(req));
    if (req.action === 'lock' || req.action === 'unlock') return out(lockMonth(req, me));
    if (req.action === 'statement') return out(customerStatement(req, me));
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
  const email = isSess(token) ? sessionEmail(token) : googleEmail(token);
  // Checked on every request (not cached) so removing someone from Members takes effect at once
  const m = members().find(x => x.email === email && x.active);
  if (!m) throw fail(email + ' is not a member of this business', 'not_member');
  return m;
}
function googleEmail(token) {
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
  return email;
}
/* Long sign-in: a Google token lasts 1 hour, so after a Google sign-in the device gets its own random key.
   Only its SHA-256 is kept (Script Properties, not the Sheet). It lasts SESS_DAYS from the last use. */
const SESS_DAYS = 180;
const isSess = t => String(t).indexOf('s1.') === 0;
const sessKey = t => 'sess:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t));
function sessionEmail(token) {
  const P = PropertiesService.getScriptProperties(), k = sessKey(token), raw = P.getProperty(k), s = raw ? JSON.parse(raw) : null, now = Date.now();
  if (!s || !(s.exp > now)) { if (s) P.deleteProperty(k); throw fail('Signed out. Please sign in again.', 'auth'); }
  if (now + SESS_DAYS * 864e5 - s.exp > 864e5) { s.exp = now + SESS_DAYS * 864e5; P.setProperty(k, JSON.stringify(s)); }   // slide, at most one write a day
  return s.email;
}
function newSession(req, me) {
  if (isSess(req.token)) throw fail('Sign in with Google to start', 'auth');   // a key cannot make more keys
  const token = 's1.' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty(sessKey(token), JSON.stringify({ email: me.email, device: String(req.device || '').slice(0, 20), at: new Date().toISOString(), exp: Date.now() + SESS_DAYS * 864e5 }));
  return { session: token, days: SESS_DAYS };
}
function endSession(req) { if (isSess(req.token)) PropertiesService.getScriptProperties().deleteProperty(sessKey(req.token)); return { ok: true }; }
// Run by hand if a phone is lost: every device must sign in with Google again
function signOutEveryone() { dropSessions(() => true); }
function dropSessions(test) { const P = PropertiesService.getScriptProperties(), all = P.getProperties(); let n = 0;
  Object.keys(all).filter(k => k.indexOf('sess:') === 0).forEach(k => { let s = {}; try { s = JSON.parse(all[k]); } catch (e) {} if (test(s)) { P.deleteProperty(k); n++; } }); return n; }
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
      catch (err) {   // send back the server's copy, so the phone puts its refused change back
        const t = c && c.table, id = c && c.row && c.row.id, cur = WRITABLE.indexOf(t) >= 0 ? readTable(ss, t, cache).byId[id] || null : null;
        results.push({ table: t, id: id, error: String(err.message || err), row: cur });
      }
    });
    Object.keys(touched).forEach(id => { try { refreshDoc(ss, cache, id); } catch (x) {} });
    if ((req.changes || []).some(c => c && c.row && /^owner/.test(c.row.kind))) { try { pushLedger(ss, cache); } catch (x) {} }
    if (queueDue()) { try { pullQueue(ss, cache); } catch (x) {} }   // before the pull below, so new invoices reach this phone now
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
  const shut = lockedMonths(ss, cache), hit = monthsOf(ss, cache, table, inc).concat(old ? monthsOf(ss, cache, table, old) : []).filter(m => shut[m]);
  if (hit.length && !(table === 'Invoices' && old && reminded(old, inc)) && !(table === 'Transactions' && old && cleared(old, inc))) throw new Error('Month ' + hit[0] + ' is locked: ask the owner to unlock it');
  if (table === 'Closes' && old) ['lockedAt', 'lockedBy', 'unlockedAt', 'unlockedBy'].forEach(k => inc[k] = old[k]);   // only lock / unlock change these
  if (table === 'Closes' && !old) ['lockedAt', 'lockedBy', 'unlockedAt', 'unlockedBy'].forEach(k => inc[k] = '');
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
  if (!old && (table === 'Invoices' || table === 'Quotes' || table === 'PurchaseOrders') && !inc.number) inc.number = nextNumber(table === 'Quotes' ? 'quote' : table === 'PurchaseOrders' ? 'po' : inc.docType || 'invoice');
  if (old && table === 'Invoices') inc.docType = old.docType;   // a credit note stays a credit note
  if (old && (table === 'Invoices' || table === 'Quotes' || table === 'PurchaseOrders')) inc.number = old.number;   // numbers never change once given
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
    if (monthsOf(ss, cache, table, r).some(m => lockedMonths(ss, cache)[m])) throw new Error('That month is locked: ask the owner to unlock it');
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
// marking an entry cleared on a bank statement is allowed in a locked month: nothing else may change
const cleared = (old, inc) => String(old.clearedAt || '') !== String(inc.clearedAt || '') && TABLES.Transactions.every(k => k === 'clearedAt' || String(old[k]) === String(inc[k]));
const reminded = (old, inc) => String(old.reminderCount || '') !== String(inc.reminderCount || '') && TABLES.Invoices.every(k => k === 'reminderCount' || k === 'lastReminderAt' || String(old[k]) === String(inc[k]));
// The newest 400 log lines, without the before/after copies
function readLog(req) {
  const sh = book().getSheetByName('Log'), last = sh.getLastRow(); if (last < 2) return { ok: true, log: [] };
  const n = Math.min(400, last - 1), v = sh.getRange(last - n + 1, 1, n, 7).getValues();
  return { ok: true, log: v.reverse().map(r => ({ at: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), email: r[1], device: r[2], action: r[3], table: r[4], recordId: r[5], summary: r[6] })) };
}
// Daily: rows deleted more than 30 days ago are removed for good, with their Drive files
function purgeDeleted() {
  dropSessions(s => !(s.exp > Date.now()));   // expired sign-ins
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

/* ---------------- month-end close ---------------- */
const isLocked = c => !c.deletedAt && !!c.lockedAt && !(c.unlockedAt && String(c.unlockedAt) > String(c.lockedAt));
function lockedMonths(ss, cache) { const o = {}; readTable(ss, 'Closes', cache).list.forEach(c => { if (isLocked(c)) o[c.month] = true; }); return o; }
// the months a row belongs to; an invoice line belongs to its invoice's month
function monthsOf(ss, cache, table, r) {
  const d = table === 'Transactions' ? [r.date] : table === 'Bills' ? [r.billDate] : table === 'Invoices' ? [r.issueDate] : table === 'FixedAssets' ? [r.purchaseDate, r.disposalDate]
    : table === 'InvoiceLines' ? [(readTable(ss, 'Invoices', cache).byId[r.invoiceId] || {}).issueDate] : table === 'Payslips' ? [r.month && r.month + '-01', r.paidDate] : r.date ? [r.date] : [];
  return d.filter(Boolean).map(x => String(x).slice(0, 7));
}
function lockMonth(req, me) {
  if (me.role !== 'owner') throw new Error('Only the owner can lock or unlock a month');
  if (!/^\d{4}-\d{2}$/.test(req.month || '')) throw new Error('Bad month');
  const lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) throw fail('Busy, try again', 'busy');
  try {
    const ss = book(), cache = {}, T = readTable(ss, 'Closes', cache), now = new Date().toISOString();
    let r = T.list.find(c => c.month === req.month && !c.deletedAt);
    if (!r) r = { id: Utilities.getUuid(), createdAt: now, createdBy: me.email, status: 'approved', month: req.month, checklist: '' };
    if (req.action === 'lock') Object.assign(r, { lockedAt: now, lockedBy: me.email }); else Object.assign(r, { unlockedAt: now, unlockedBy: me.email });
    if (req.checklist) r.checklist = String(req.checklist).slice(0, 2000);
    Object.assign(r, { updatedAt: now, updatedBy: me.email, syncedAt: now });
    writeRow(ss, 'Closes', T, r);
    log(ss, me, String(req.device || ''), req.action, 'Closes', r.id, (req.action === 'lock' ? 'Locked ' : 'Unlocked ') + req.month, null, r);
    return { ok: true, row: r };
  } finally { lock.releaseLock(); }
}

/* ---------------- Ledger link: owner capital and drawings also land in the owner's personal Ledger ---------------- */
// Script Properties: LEDGER_URL (Ledger's /exec), LEDGER_KEY (its secret KEY), LEDGER_ACCOUNT (the Ledger account name the money goes to or from),
// LEDGER_CATEGORY (optional Ledger category name). Ledger merges by id, so ids are fixed: biz-<id>. Edits send it again; deletes go in del.
const ledgerTag = r => !r.deletedAt && (r.status || 'approved') === 'approved' ? 'biz-' + r.id + '|' + r.updatedAt : r.ledgerRef ? 'gone' : '';
function ledgerTx(r, accId, catId, biz, u) {
  const a = Math.round((Number(r.amount) || 0) * 100) / 100, draw = r.kind === 'ownerDraw';
  return { id: 'biz-' + r.id, u: u, date: r.date, desc: (draw ? 'Drawings from ' : 'Capital into ') + biz, amt: draw ? a : -a, cat: catId || '', acc: accId, shop: '', note: (r.note ? r.note + ' · ' : '') + 'From the Business app', att: [], tr: 0, to: '' };
}
// daily retry for anything that did not reach Ledger at sync time (a trigger passes an event, so it gets its own entry point)
function ledgerDaily() { return underLock(() => pushLedger(book(), {})); }
function pushLedger(ss, cache) {
  const P = PropertiesService.getScriptProperties(), url = P.getProperty('LEDGER_URL'), key = P.getProperty('LEDGER_KEY'), accName = P.getProperty('LEDGER_ACCOUNT');
  if (!url || !key || !accName) return 'off';
  cache = cache || {};
  const owner = members().find(m => m.role === 'owner' && m.active), T = readTable(ss, 'Transactions', cache);
  const need = T.list.filter(r => /^owner/.test(r.kind) && (!r.partyId || !owner || r.partyId === owner.email) && ledgerTag(r) !== String(r.ledgerRef || '') && !(ledgerTag(r) === '' && !r.ledgerRef));
  if (!need.length) return 'nothing';
  const call = body => { const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain', payload: JSON.stringify(body), muteHttpExceptions: true }); const j = JSON.parse(res.getContentText() || '{}'); if (j.error) throw new Error('Ledger: ' + j.error); return j; };
  try {
    const L = call({ action: 'read', key: key }).data || {}, acc = (L.accs || []).find(a => String(a.name).toLowerCase() === accName.toLowerCase());
    if (!acc) throw new Error('Ledger has no account called ' + accName);
    const cn = (P.getProperty('LEDGER_CATEGORY') || '').toLowerCase(), cat = cn ? (L.cats || []).find(c => String(c.name).toLowerCase() === cn) : null;
    const u = Date.now(), tx = [], del = {}, biz = settings().businessName || 'Business';
    need.forEach(r => { if (ledgerTag(r) === 'gone') del['biz-' + r.id] = u; else tx.push(ledgerTx(r, acc.id, cat && cat.id, biz, u)); });
    call({ action: 'sync', key: key, data: { cfg: { u: 0 }, tx: tx, del: del }, full: true });
    const now = new Date().toISOString();
    need.forEach(r => writeRow(ss, 'Transactions', T, Object.assign(r, { ledgerRef: ledgerTag(r) === 'gone' ? '' : ledgerTag(r), syncedAt: now })));
    setSetting('ledgerStatus', 'OK · ' + need.length + ' sent ' + Utilities.formatDate(new Date(), TZ, 'd MMM HH:mm'));
    return 'sent ' + need.length;
  } catch (e) { setSetting('ledgerStatus', 'Error: ' + e.message); throw e; }
}

/* ---------------- Queue link: finished orders from the Queue booking app become paid invoices ---------------- */
// Script Properties: QUEUE_URL (Queue's /exec), QUEUE_KEY (the EXPORT_KEY in Queue's script). The account the money goes into is
// picked in Settings → Queue link (queueAccountId). Ids are fixed (queue-<order no.>), so an order is added once, even if its invoice is deleted later.
const qId = s => 'queue-' + String(s).replace(/[^\w-]/g, '').slice(0, 40);
const qText = (v, n) => String(v == null ? '' : v).replace(/^[=+\-@\s]+/, '').slice(0, n);   // public text: never a Sheets formula
const qOk = o => !!o && /^[A-Za-z0-9]{1,20}$/.test(String(o.id)) && /^\d{4}-\d{2}-\d{2}$/.test(String(o.date)) && isFinite(Number(o.total)) && Number(o.total) > 0;
// at most one fetch every 10 minutes from sync; the 5am trigger catches the rest
function queueDue() {
  const P = PropertiesService.getScriptProperties(); if (!P.getProperty('QUEUE_URL') || !P.getProperty('QUEUE_KEY')) return false;
  const C = CacheService.getScriptCache(); if (C.get('queueAt')) return false; C.put('queueAt', '1', 600); return true;
}
function queueDaily() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) return 'busy';
  try { return pullQueue(book(), {}); } finally { lock.releaseLock(); }
}
function pullQueue(ss, cache) {
  const P = PropertiesService.getScriptProperties(), url = P.getProperty('QUEUE_URL'), key = P.getProperty('QUEUE_KEY');
  if (!url || !key) return 'off';
  try {
    const acc = readTable(ss, 'Accounts', cache).byId[settings().queueAccountId];
    if (!acc || acc.deletedAt) throw new Error('Pick the account the money goes into (Settings → Queue link)');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) throw new Error('QUEUE_URL must be the Queue /exec link');
    const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain', payload: JSON.stringify({ action: 'export', key: key }), muteHttpExceptions: true });
    let j = {}; try { j = JSON.parse(res.getContentText() || '{}'); } catch (x) { throw new Error('Queue did not answer (check QUEUE_URL)'); }
    if (!j.ok) throw new Error('Queue: ' + (j.error || 'no answer'));
    const r = importQueue(ss, cache, Array.isArray(j.orders) ? j.orders : [], acc.id, new Date().toISOString());
    setSetting('queueStatus', 'OK · ' + (r.added ? r.added + ' order' + (r.added > 1 ? 's' : '') + ' added' : 'nothing new') + (r.locked ? ' · ' + r.locked + ' waiting: month locked' : '') + ' · ' + Utilities.formatDate(new Date(), TZ, 'd MMM HH:mm'));
    return 'added ' + r.added;
  } catch (e) { setSetting('queueStatus', 'Error: ' + e.message); throw e; }
}
// The invoice, its lines and the payment for one Queue order (pure, so it can be tested). Lines must add up to the order's total, else one line.
function queueRows(o, accId, custId, catId, number, now) {
  const id = qId(o.id), c = v => Math.round((Number(v) || 0) * 100), base = { createdAt: now, createdBy: 'queue', updatedAt: now, updatedBy: 'queue', deletedAt: '', status: 'approved', syncedAt: now };
  let L = (Array.isArray(o.lines) ? o.lines : []).slice(0, 50).map(l => ({ qty: Number(l && l.qty) || 0, price: Number(l && l.unitPrice) || 0, desc: qText(l && l.desc, 200) }));
  if (!L.length || L.some(l => !(l.qty > 0) || l.price < 0) || L.reduce((s, l) => s + Math.round(c(l.price) * l.qty), 0) !== c(o.total)) L = [{ qty: 1, price: c(o.total) / 100, desc: qText(o.summary, 200) || 'Queue order' }];
  const lines = L.map((l, i) => Object.assign({ id: id + '-L' + (i + 1), invoiceId: id, itemId: '', description: l.desc, qty: l.qty, unitPrice: Math.round(c(l.price)) / 100, amount: Math.round(c(l.price) * l.qty) / 100, taxRate: '', depositId: '' }, base));
  const inv = Object.assign({ id: id, number: number, customerId: custId, issueDate: o.date, dueDate: o.date, subtotal: 0, discount: 0, total: 0, paid: 0, docStatus: 'sent', docType: '' }, base);
  const pay = Object.assign({ id: id + '-pay', date: o.date, kind: 'income', amount: c(o.total) / 100, accountId: accId, categoryId: catId, partyId: custId, invoiceId: id, shop: qText(o.name, 80), note: qText('Queue #' + o.id + (o.note ? ' · ' + o.note : ''), 300) }, base);
  return { inv: inv, lines: lines, pay: pay };
}
function importQueue(ss, cache, orders, accId, now) {
  const I = readTable(ss, 'Invoices', cache), Ln = readTable(ss, 'InvoiceLines', cache), Tx = readTable(ss, 'Transactions', cache), Cu = readTable(ss, 'Customers', cache), shut = lockedMonths(ss, cache);
  const cats = readTable(ss, 'Categories', cache).list.filter(x => !x.deletedAt && x.kind === 'income'), cat = (cats.find(x => /^sales$/i.test(x.name)) || cats[0] || {}).id || '';
  let added = 0, locked = 0;
  orders.filter(qOk).slice(0, 300).forEach(o => {
    if (I.byId[qId(o.id)]) return;
    if (shut[String(o.date).slice(0, 7)]) { locked++; return; }
    const digits = String(o.phone || '').replace(/\D/g, '').slice(0, 15);
    let cu = digits && Cu.list.find(x => !x.deletedAt && String(x.phone).replace(/\D/g, '') === digits);
    if (!cu) {
      let cid = 'queue-c' + (digits || Utilities.getUuid().slice(0, 8)); if (Cu.byId[cid]) cid += '-' + Date.now().toString(36);
      cu = { id: cid, createdAt: now, createdBy: 'queue', updatedAt: now, updatedBy: 'queue', deletedAt: '', status: 'approved', syncedAt: now, name: qText(o.name, 80) || 'Walk-in', phone: digits };
      writeRow(ss, 'Customers', Cu, cu);
    }
    const r = queueRows(o, accId, cu.id, cat, nextNumber('invoice'), now);
    writeRow(ss, 'Invoices', I, r.inv); r.lines.forEach(l => writeRow(ss, 'InvoiceLines', Ln, l)); writeRow(ss, 'Transactions', Tx, r.pay);
    refreshDoc(ss, cache, r.inv.id);   // totals and "paid" come from the lines and the payment, as for any invoice
    log(ss, { email: 'queue' }, 'server', 'create', 'Invoices', r.inv.id, 'From Queue #' + o.id + ': ' + r.inv.number + ' · ' + cu.name + ' · RM ' + (Number(o.total) || 0).toFixed(2), null, r.inv);
    added++;
  });
  return { added: added, locked: locked };
}

/* ---------------- customer statement of account (PDF) ---------------- */
// invoices add, payments take away; opening balance is everything before `from`
function statementRows(invs, pays, from, to) {
  const c = v => Math.round((Number(v) || 0) * 100), on = r => !r.deletedAt && (r.status || 'approved') === 'approved', issued = i => i.docStatus !== 'draft' && i.docStatus !== 'void';
  const I = invs.filter(i => on(i) && issued(i)), P = pays.filter(on);
  // a credit note takes away; a refund paid out adds back; using a credit note against an invoice changes nothing in total
  const sg = i => i.docType === 'credit' ? -1 : 1, pv = t => t.kind === 'refund' ? c(t.amount) : -c(t.amount), name = { credit: 'Credit note ', debit: 'Debit note ' };
  const open = I.filter(i => i.issueDate < from).reduce((s, i) => s + sg(i) * c(i.total), 0) + P.filter(t => t.date < from).reduce((s, t) => s + pv(t), 0);
  const ev = I.filter(i => i.issueDate >= from && i.issueDate <= to).map(i => ({ date: i.issueDate, text: (name[i.docType] || 'Invoice ') + i.number, amt: sg(i) * c(i.total) }))
    .concat(P.filter(t => t.date >= from && t.date <= to).map(t => ({ date: t.date, text: (t.kind === 'refund' ? 'Refund paid' : 'Payment received') + (t.note ? ' · ' + t.note : ''), amt: pv(t) }))).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : b.amt - a.amt);
  let bal = open; ev.forEach(e => { bal += e.amt; e.bal = bal; });
  return { open: open, rows: ev, close: bal };
}
function customerStatement(req, me) {
  const ss = book(), cache = {}, cu = readTable(ss, 'Customers', cache).byId[req.customerId];
  if (!cu) throw new Error('Customer not synced yet');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(req.to || '')) throw new Error('Bad dates');
  const invs = readTable(ss, 'Invoices', cache).list.filter(i => i.customerId === cu.id), ids = {}; invs.forEach(i => ids[i.id] = 1);
  const st = statementRows(invs, readTable(ss, 'Transactions', cache).list.filter(t => t.kind === 'income' && ids[t.invoiceId] || t.kind === 'refund' && ids[t.creditId]), req.from, req.to), s = settings();
  const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]), m = c => (c < 0 ? '-' : '') + 'RM ' + (Math.abs(c) / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const html = '<html><body style="font-family:Arial,sans-serif;font-size:11pt;margin:30px">' + logoTag(s) + '<b style="font-size:16pt">' + e(s.businessName) + '</b><br>' + e(s.address).replace(/\n/g, '<br>') +
    '<h2>Statement of account</h2><p>' + e(cu.name) + '<br>' + e(cu.address).replace(/\n/g, '<br>') + '</p><p>Period: ' + req.from + ' to ' + req.to + '</p>' +
    '<table width="100%" cellpadding="6" style="border-collapse:collapse"><tr style="background:#eee"><th align="left">Date</th><th align="left">Details</th><th align="right">Amount</th><th align="right">Balance</th></tr>' +
    '<tr><td>' + req.from + '</td><td>Balance brought forward</td><td></td><td align="right">' + m(st.open) + '</td></tr>' +
    st.rows.map(r => '<tr style="border-bottom:1px solid #ddd"><td>' + r.date + '</td><td>' + e(r.text) + '</td><td align="right">' + m(r.amt) + '</td><td align="right">' + m(r.bal) + '</td></tr>').join('') +
    '<tr><td></td><td><b>Balance due</b></td><td></td><td align="right"><b>' + m(st.close) + '</b></td></tr></table>' + (s.bankDetails ? '<p><b>Payment details</b><br>' + e(s.bankDetails).replace(/\n/g, '<br>') + '</p>' : '') + '</body></html>';
  const f = monthFolder('Statements', req.to).createFile(Utilities.newBlob(html, 'text/html', 'x.html').getAs('application/pdf').setName('SOA_' + String(cu.name).replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 40) + '_' + req.to + '.pdf'));
  if (req.share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (x) {} }
  log(ss, me, String(req.device || ''), 'pdf', 'Customers', cu.id, 'Made statement for ' + cu.name + ' to ' + req.to, null, null);
  return { url: f.getUrl(), balance: st.close / 100 };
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
  ['date', 'issueDate', 'dueDate', 'billDate', 'nextDate', 'endDate', 'validUntil', 'purchaseDate', 'disposalDate', 'startDate', 'fromDate', 'toDate', 'loanStart', 'retentionDue', 'retireDate', 'clearedAt'].forEach(k => { if (o[k] && !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) throw new Error(k + ' must be YYYY-MM-DD'); });
  if ((table === 'Targets' || table === 'Closes') && !/^\d{4}-\d{2}$/.test(o.month)) throw new Error('month must be YYYY-MM');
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
  const stmt = req.kind === 'statement';
  if (stmt ? req.mime !== 'text/csv' : !/^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(req.mime || '')) throw new Error(stmt ? 'Bank statements are uploaded as CSV' : 'Only photos and PDFs can be uploaded');
  if (!req.data || req.data.length > 14 * 1024 * 1024) throw new Error('File is too big (max 10 MB)');
  const ext = stmt ? 'csv' : req.mime === 'application/pdf' ? 'pdf' : req.mime.split('/')[1].replace('jpeg', 'jpg');
  const bill = req.kind === 'bill', name = stmt ? 'Bank_' + String(req.shop || '').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 60) + '_' + (/^\d{4}-\d{2}-\d{2}$/.test(req.date || '') ? req.date : 'statement') + '.' + ext
    : bill ? billName(req.date, req.shop, ext) : receiptName(req.date, req.shop, req.amount, ext);
  const blob = Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, name);
  const f = monthFolder(stmt ? 'Statements' : bill ? 'Bills' : 'Receipts', req.date).createFile(blob);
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
  if (c.table === 'Transactions' && r.creditId) touched[r.creditId] = 1;
  if (c.table === 'Bills') touched[r.id] = 1;
  if (c.table === 'Transactions' && r.billId) touched[r.billId] = 1;
}
// Totals and status come from the lines and payments, never from what a phone sent,
// so two phones recording payments offline still add up.
// same rule as docState() in index.html: SST per line (a discount lowers it in proportion); lines in the document's currency,
// total and tax kept in RM at the document's rate (fxRate is text: 4+ decimals), fxTotal in that currency
function docTax(lines, discount) {
  const c = v => Math.round((Number(v) || 0) * 100), sub = lines.reduce((s, l) => s + c(l.amount), 0), raw = lines.reduce((s, l) => s + Math.round(c(l.amount) * (Number(l.taxRate) || 0) / 100), 0);
  return sub ? Math.round(raw * Math.max(0, sub - c(discount)) / sub) : 0;
}
function docState(doc, lines, payments, isQuote) {
  const c = v => Math.round((Number(v) || 0) * 100), fgn = !!doc.currency && doc.currency !== 'MYR', fx = fgn ? Number(doc.fxRate) || 1 : 1;
  const sub = lines.reduce((s, l) => s + c(l.amount), 0), tax = docTax(lines, doc.discount), own = Math.max(0, sub - c(doc.discount)) + tax, total = Math.round(own * fx), paid = payments.reduce((s, t) => s + c(t.amount), 0);
  const o = { subtotal: sub / 100, tax: Math.round(tax * fx) / 100, total: total / 100, fxTotal: fgn ? own / 100 : '' };
  if (isQuote) return o;
  o.paid = paid / 100;
  o.docStatus = doc.docStatus === 'draft' || doc.docStatus === 'void' ? doc.docStatus : total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partPaid' : 'sent';
  return o;
}
// what counts against a document: payments and credits for an invoice or debit note; uses and refunds for a credit note
const usedBy = (d, t) => d.docType === 'credit' ? t.creditId === d.id && (t.kind === 'credit' || t.kind === 'refund') : t.invoiceId === d.id && (t.kind === 'income' || t.kind === 'credit');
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
  const pays = table === 'Invoices' ? readTable(ss, 'Transactions', cache).list.filter(t => liveRow(t) && usedBy(doc, t)) : [];
  const st = docState(doc, lines, pays, table === 'Quotes');
  if (Object.keys(st).every(k => String(doc[k]) === String(st[k]))) return;
  writeRow(ss, table, T, Object.assign(doc, st, { syncedAt: new Date().toISOString() }));
}
function writeRow(ss, table, T, r) {
  const vals = cols(table).map(k => r[k] === undefined || r[k] === null ? '' : r[k]), sh = ss.getSheetByName(table);
  if (T.rowNo[r.id]) sh.getRange(T.rowNo[r.id], 1, 1, vals.length).setValues([vals]);
  else { sh.appendRow(vals); T.rowNo[r.id] = sh.getLastRow(); T.list.push(r); T.byId[r.id] = r; }
}
// Jobs outside sync() take the same lock, and change only their own cells, so they never write back an old copy of a row
function underLock(fn) {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) throw fail('Busy, try again', 'busy');
  try { return fn(); } finally { lock.releaseLock(); }
}
function setCells(ss, table, id, o) {
  const T = readTable(ss, table, {}), n = T.rowNo[id], C = cols(table), sh = ss.getSheetByName(table);
  if (!n) throw new Error('Not synced yet: sync, then try again');
  Object.keys(o).forEach(k => sh.getRange(n, C.indexOf(k) + 1).setValue(o[k]));
}
const NUMBERING = { invoice: ['nextInvoiceNo', 'invoicePrefix', 'INV-'], quote: ['nextQuoteNo', 'quotePrefix', 'QUO-'], credit: ['nextCreditNo', 'creditPrefix', 'CN-'], debit: ['nextDebitNo', 'debitPrefix', 'DN-'], receipt: ['nextReceiptNo', 'receiptPrefix', 'RCP-'], po: ['nextPoNo', 'poPrefix', 'PO-'] };
function nextNumber(kind) {
  const k = NUMBERING[kind] || NUMBERING.invoice, s = settings(), n = +s[k[0]] || 1;
  setSetting(k[0], n + 1);
  return (s[k[1]] || k[2]) + String(n).padStart(4, '0');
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
// Logo: the full picture is kept in the Business folder (read when a PDF is made); a small copy goes in Settings for the app to show
function saveLogo(req, me) {
  if (me.role !== 'owner') throw new Error('Only the owner can change the logo');
  const qr = req.kind === 'qr', K = qr ? ['qrFileId', 'qrThumb', 'DuitNowQR', 'DuitNow QR'] : ['logoFileId', 'logoThumb', 'Logo', 'logo'];
  const lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) throw fail('Busy, try again', 'busy');
  try {
    const old = settings()[K[0]];
    let id = '', thumb = '';
    if (req.data) {
      if (!/^image\/(png|jpeg)$/.test(req.mime || '')) throw new Error('Logo must be a PNG or JPG picture');
      if (String(req.data).length > 1500000) throw new Error('Logo picture is too big');
      if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(req.thumb || '') || req.thumb.length > 20000) throw new Error('Bad logo preview');
      id = DriveApp.getFolderById(prop('ROOT_FOLDER_ID')).createFile(Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, K[2] + '.' + (req.mime === 'image/png' ? 'png' : 'jpg'))).getId();
      thumb = req.thumb;
    }
    if (old) { try { DriveApp.getFileById(old).setTrashed(true); } catch (x) {} }
    setSetting(K[0], id); setSetting(K[1], thumb);
    log(book(), me, String(req.device || ''), 'update', 'Settings', '', (id ? 'Changed the ' : 'Removed the ') + K[3], null, null);
    return { ok: true, settings: settings() };
  } finally { lock.releaseLock(); }
}
// the logo as an <img> for the PDF; a missing or unreadable file just leaves it out
function imgTag(id, style) {
  if (!id) return '';
  try { const b = DriveApp.getFileById(id).getBlob(); return '<img src="data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()) + '" style="' + style + '">'; } catch (x) { return ''; }
}
const logoTag = s => s.logoFileId ? imgTag(s.logoFileId, 'max-height:70px;max-width:220px') + '<br>' : '';
const qrTag = s => s.qrFileId ? '<p>' + imgTag(s.qrFileId, 'width:130px;height:130px') + '<br><span style="font-size:9pt">Scan to pay with DuitNow</span></p>' : '';

// Invoice or quote as a PDF in Business/Invoices/YYYY-MM/, e.g. INV-0015_CustomerC.pdf
function invoicePdf(req, me) {
  const ss = book(), cache = {}, isQ = !!readTable(ss, 'Quotes', cache).byId[req.id], table = isQ ? 'Quotes' : 'Invoices';
  const T = readTable(ss, table, cache), d = T.byId[req.id];
  if (!d) throw new Error('Not synced yet: sync, then try the PDF again');
  const s = settings(), cu = readTable(ss, 'Customers', cache).byId[d.customerId] || {};
  const lines = readTable(ss, 'InvoiceLines', cache).list.filter(l => l.invoiceId === d.id && !l.deletedAt);
  const pays = isQ ? [] : readTable(ss, 'Transactions', cache).list.filter(t => t.invoiceId === d.id && t.kind === 'income' && !t.deletedAt);
  const dOrder = req.kind === 'do' && !isQ, ref = d.refId ? (T.byId[d.refId] || {}).number || '' : '';
  const blob = Utilities.newBlob(docHtml(d, s, cu, lines, pays, isQ, { mode: dOrder ? 'do' : '', ref: ref }), 'text/html', 'x.html').getAs('application/pdf')
    .setName((dOrder ? 'DO-' : '') + (d.number || 'DRAFT') + '_' + String(cu.name || 'Customer').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 40) + '.pdf');
  if (d.pdfFileId && !dOrder) { try { DriveApp.getFileById(d.pdfFileId).setTrashed(true); } catch (x) {} }
  const f = monthFolder(dOrder ? 'Delivery orders' : 'Invoices', d.issueDate).createFile(blob);
  // shortcut: link sharing is set when asked (WhatsApp send); a Workspace admin policy may refuse it
  if (req.share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (x) {} }
  if (!isQ && !dOrder) {
    underLock(() => setCells(ss, table, req.id, { pdfFileId: f.getId(), syncedAt: new Date().toISOString() }));
  }
  log(ss, me, String(req.device || ''), 'pdf', table, d.id, 'Made PDF of ' + d.number, null, null);
  return { fileId: f.getId(), url: f.getUrl() };
}
function docHtml(d, s, cu, lines, pays, isQ, o) {
  o = o || {}; const DO = o.mode === 'do', CN = !isQ && d.docType === 'credit', bill = !isQ && !DO && !CN;
  const title = isQ ? 'QUOTATION' : DO ? 'DELIVERY ORDER' : CN ? 'CREDIT NOTE' : d.docType === 'debit' ? 'DEBIT NOTE' : d.docType === 'deposit' ? 'DEPOSIT INVOICE' : 'INVOICE';
  const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // a foreign-currency document shows its own currency; payments (kept in RM) are turned back at the document's rate
  const fgn = !!d.currency && d.currency !== 'MYR', fx = fgn ? Number(d.fxRate) || 1 : 1, cur = fgn ? e(d.currency) + ' ' : 'RM ';
  const m = v => cur + (Number(v) || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dt = v => v ? Utilities.formatDate(new Date(v + 'T00:00:00'), TZ, 'd MMM yyyy') : '';
  const tax = docTax(lines, d.discount) / 100, total = fgn ? Number(d.fxTotal) || 0 : Number(d.total) || 0;
  const paid = Math.round(pays.reduce((a, t) => a + (Number(t.amount) || 0), 0) / fx * 100) / 100, due = Math.max(0, Math.round((total - paid) * 100) / 100);
  const nl = v => e(v).replace(/\n/g, '<br>');
  return '<html><body style="font-family:Arial,sans-serif;font-size:11pt;color:#111;margin:30px">' +
    '<table width="100%"><tr><td valign="top">' + logoTag(s) + '<b style="font-size:16pt">' + e(s.businessName) + '</b><br>' + (s.ssmNo ? 'Reg. no: ' + e(s.ssmNo) + '<br>' : '') + nl(s.address) +
    (s.phone ? '<br>' + e(s.phone) : '') + (s.email ? '<br>' + e(s.email) : '') + (s.tin ? '<br>TIN: ' + e(s.tin) : '') + (s.sstNo ? '<br>SST no: ' + e(s.sstNo) : '') + '</td>' +
    '<td valign="top" align="right"><b style="font-size:20pt">' + title + '</b>' + (bill && paid > 0 && due === 0 ? '<br><b style="font-size:14pt;color:#2a7a00;border:2px solid #2a7a00;padding:2px 8px">PAID</b>' : '') + '<br>' + (DO ? 'DO-' : '') + e(d.number || 'DRAFT') +
    '<br>Date: ' + dt(d.issueDate) + (isQ ? '<br>Valid until: ' + dt(d.validUntil) : bill && d.dueDate ? '<br>Due: ' + dt(d.dueDate) : '') + (o.ref ? '<br>For invoice: ' + e(o.ref) : DO ? '<br>Invoice: ' + e(d.number) : '') + '</td></tr></table>' +
    '<p><b>' + (DO ? 'Deliver to' : CN ? 'Credit to' : 'Bill to') + '</b><br>' + e(cu.name) + '<br>' + nl(cu.address) + (cu.tin ? '<br>TIN: ' + e(cu.tin) : '') + (cu.regNo ? '<br>Reg. no: ' + e(cu.regNo) : '') + '</p>' +
    (DO ? '<table width="100%" cellpadding="6" style="border-collapse:collapse"><tr style="background:#eee"><th align="left">Description</th><th align="right">Qty</th></tr>' +
      lines.map(l => '<tr style="border-bottom:1px solid #ddd"><td>' + e(l.description) + '</td><td align="right">' + e(l.qty) + '</td></tr>').join('') +
      '</table><table width="100%" style="margin-top:60px"><tr><td>Delivered by: ____________________</td><td align="right">Received in good order by: ____________________</td></tr><tr><td></td><td align="right">Name / IC / date: ____________________</td></tr></table>' +
      '<p style="color:#777;font-size:9pt">Computer-generated delivery order.</p></body></html>' :
    '<table width="100%" cellpadding="6" style="border-collapse:collapse"><tr style="background:#eee"><th align="left">Description</th><th align="right">Qty</th><th align="right">Unit price</th><th align="right">Amount</th></tr>' +
    lines.map(l => '<tr style="border-bottom:1px solid #ddd"><td>' + e(l.description) + (Number(l.taxRate) ? ' <span style="color:#555;font-size:9pt">(SST ' + e(Number(l.taxRate)) + '%)</span>' : '') + '</td><td align="right">' + e(l.qty) + '</td><td align="right">' + m(l.unitPrice) + '</td><td align="right">' + m(l.amount) + '</td></tr>').join('') +
    '<tr><td colspan="3" align="right">Subtotal</td><td align="right">' + m(d.subtotal) + '</td></tr>' +
    (Number(d.discount) ? '<tr><td colspan="3" align="right">Discount</td><td align="right">-' + m(d.discount) + '</td></tr>' : '') +
    (tax ? '<tr><td colspan="3" align="right">SST</td><td align="right">' + m(tax) + '</td></tr>' : '') +
    '<tr><td colspan="3" align="right"><b>Total</b></td><td align="right"><b>' + m(total) + '</b></td></tr>' +
    (fgn ? '<tr><td colspan="4" align="right" style="color:#555;font-size:9pt">Rate 1 ' + e(d.currency) + ' = RM ' + e(d.fxRate) + ' · total RM ' + (Number(d.total) || 0).toFixed(2) + '</td></tr>' : '') +
    (isQ ? '' : CN ? (paid ? '<tr><td colspan="3" align="right">Used or refunded</td><td align="right">-' + m(paid) + '</td></tr>' : '') + '<tr><td colspan="3" align="right"><b>Credit left</b></td><td align="right"><b>' + m(due) + '</b></td></tr>'
      : (paid ? '<tr><td colspan="3" align="right">Paid</td><td align="right">-' + m(paid) + '</td></tr>' : '') + '<tr><td colspan="3" align="right"><b>Balance due</b></td><td align="right"><b>' + m(due) + '</b></td></tr>'
        + (Number(d.retention) > 0 ? '<tr><td colspan="3" align="right">of which retention, due ' + e(d.retentionDue) + '</td><td align="right">' + m(d.retention) + '</td></tr>' : '')) +
    '</table>' + (bill && s.bankDetails ? '<p><b>Payment details</b><br>' + nl(s.bankDetails) + '</p>' : '') + (bill && due > 0 ? qrTag(s) : '') + (s.invoiceNote && !CN ? '<p>' + nl(s.invoiceNote) + '</p>' : '') +
    '<p style="color:#777;font-size:9pt">' + (s.sstNo ? '' : 'Not registered for SST. ') + 'Computer-generated document; no signature required.</p></body></html>');
}

// Official receipt for money received; numbered once (RCP-0001), filed in Drive › Business › Issued receipts
function paymentReceipt(req, me) {
  const ss = book(), cache = {}, T = readTable(ss, 'Transactions', cache), t = T.byId[req.id];
  if (!t || t.deletedAt) throw new Error('Not synced yet: sync, then try again');
  if (t.kind !== 'income') throw new Error('Receipts are only for money received');
  if ((t.status || 'approved') !== 'approved') throw new Error('This payment is still waiting for OK');
  const inv = t.invoiceId ? readTable(ss, 'Invoices', cache).byId[t.invoiceId] : null, cu = readTable(ss, 'Customers', cache).byId[(inv || {}).customerId || t.partyId] || { name: t.shop || '' };
  if (!t.receiptNo) t.receiptNo = underLock(() => {   // read again under the lock, so two taps never take two numbers or the same one
    const no = readTable(ss, 'Transactions', {}).byId[t.id].receiptNo || nextNumber('receipt');
    setCells(ss, 'Transactions', t.id, { receiptNo: no, syncedAt: new Date().toISOString() });
    return no;
  });
  const s = settings(), ac = readTable(ss, 'Accounts', cache).byId[t.accountId] || {};
  const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]), m = v => 'RM ' + (Number(v) || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const left = inv ? Math.max(0, Math.round((Number(inv.total) || 0) * 100) - Math.round((Number(inv.paid) || 0) * 100)) / 100 : 0;
  const html = '<html><body style="font-family:Arial,sans-serif;font-size:11pt;color:#111;margin:30px"><table width="100%"><tr><td valign="top">' + logoTag(s) + '<b style="font-size:16pt">' + e(s.businessName) + '</b><br>' +
    (s.ssmNo ? 'Reg. no: ' + e(s.ssmNo) + '<br>' : '') + e(s.address).replace(/\n/g, '<br>') + (s.phone ? '<br>' + e(s.phone) : '') + '</td><td valign="top" align="right"><b style="font-size:20pt">OFFICIAL RECEIPT</b><br>' + e(t.receiptNo) +
    '<br>Date: ' + Utilities.formatDate(new Date(t.date + 'T00:00:00'), TZ, 'd MMM yyyy') + '</td></tr></table>' +
    '<table cellpadding="8" style="margin-top:24px;font-size:12pt"><tr><td>Received from</td><td><b>' + e(cu.name) + '</b></td></tr><tr><td>The sum of</td><td><b style="font-size:16pt">' + m(t.amount) + '</b></td></tr>' +
    '<tr><td>Being payment for</td><td>' + (inv ? (inv.docType === 'debit' ? 'Debit note ' : 'Invoice ') + e(inv.number) : e(t.note || 'Sales')) + '</td></tr><tr><td>Paid into</td><td>' + e(ac.name || '') + (t.note && inv ? ' · ' + e(t.note) : '') + '</td></tr>' +
    (inv ? '<tr><td>Balance still due</td><td>' + m(left) + '</td></tr>' : '') + '</table>' +
    '<p style="color:#777;font-size:9pt;margin-top:40px">Computer-generated receipt; no signature required.</p></body></html>';
  const f = monthFolder('Issued receipts', t.date).createFile(Utilities.newBlob(html, 'text/html', 'x.html').getAs('application/pdf').setName(t.receiptNo + '_' + String(cu.name || '').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 40) + '.pdf'));
  if (req.share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (x) {} }
  log(ss, me, String(req.device || ''), 'pdf', 'Transactions', t.id, 'Made receipt ' + t.receiptNo, null, null);
  return { url: f.getUrl(), receiptNo: t.receiptNo, row: t };
}

// payslip PDF, filed in Drive Payslips/YYYY-MM; the slip's figures are the ones saved from the app
function payslipPdf(req, me) {
  const ss = book(), cache = {}, p = readTable(ss, 'Payslips', cache).byId[req.id];
  if (!p || p.deletedAt) throw new Error('Not synced yet: sync, then try again');
  const em = readTable(ss, 'Employees', cache).byId[p.employeeId] || {}, s = settings(), c = v => Math.round((Number(v) || 0) * 100);
  const yr = readTable(ss, 'Payslips', cache).list.filter(q => !q.deletedAt && q.employeeId === p.employeeId && String(q.month).slice(0, 4) === String(p.month).slice(0, 4) && String(q.month) <= String(p.month));
  const ytd = k => yr.reduce((a, q) => a + k.reduce((b, f) => b + c(q[f]), 0), 0);
  const e = v => String(v == null ? '' : v).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]), m = cents => 'RM ' + (cents / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // every block full width, the same border, padding and column widths (the app's print copy uses the same layout)
  const C = 'border:1px solid #999;padding:7px 9px', T = (cols, rows) => `<table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:14px;font-size:10pt">${cols.map(w => `<col width="${w}%">`).join('')}${rows}</table>`;
  const bar = (t, n) => `<tr><td colspan="${n}" style="${C};background:#eef3e0"><b>${t}</b></td></tr>`, amt = v => `<td style="${C}" align="right">${v}</td>`, lab = v => `<td style="${C}">${v}</td>`;
  const grid = (t, cols) => T(cols.map(() => 100 / cols.length), bar(t, cols.length) + `<tr>${cols.map(x => `<td style="${C};background:#f6f6f6;color:#444" align="center">${x[0]}</td>`).join('')}</tr><tr>${cols.map((x, i) => `<td style="${C}" align="center">${i === cols.length - 1 ? '<b>' + m(x[1]) + '</b>' : m(x[1])}</td>`).join('')}</tr>`);
  const earn = [['Basic salary', c(p.basic)], ['Allowances', c(p.allowance)], ['Overtime' + (Number(p.otHours) ? ' (' + e(p.otHours) + ' hours)' : ''), c(p.overtime)]].filter(x => x[1] || x[0] === 'Basic salary');
  const ded = [['EPF (KWSP)', c(p.epfEe)], ['SOCSO (PERKESO)', c(p.socsoEe)], ['EIS (SIP)', c(p.eisEe)], ['PCB / MTD', c(p.pcb)], ['Zakat', c(p.zakat)], ['Other deductions', c(p.deduction)]].filter(x => x[1] || /EPF|SOCSO|EIS|PCB/.test(x[0]));
  const n = Math.max(earn.length, ded.length), gross = earn.reduce((a, x) => a + x[1], 0), dsum = ded.reduce((a, x) => a + x[1], 0);
  const info = [['Name', em.name], ['IC no.', em.icNo], ['Position', em.position], ['Bank account', em.bankAccount], ['EPF no.', em.epfNo], ['SOCSO no.', em.socsoNo], ['Income tax no.', em.taxNo],
    ['Pay date', p.paidDate ? Utilities.formatDate(new Date(p.paidDate + 'T00:00:00'), TZ, 'd MMM yyyy') : '']];
  const mon = Utilities.formatDate(new Date(p.month + '-01T00:00:00'), TZ, 'MMMM yyyy'), last = new Date(Number(p.month.slice(0, 4)), Number(p.month.slice(5, 7)), 0).getDate(), Y = k => ytd(k);
  const html = '<html><body style="font-family:Arial,sans-serif;font-size:10.5pt;color:#111;margin:30px">' +
    `<table width="100%"><tr><td valign="top">${logoTag(s)}<b style="font-size:15pt">${e(s.businessName)}</b><br>${s.ssmNo ? 'Reg. no: ' + e(s.ssmNo) + '<br>' : ''}${e(s.address).replace(/\n/g, '<br>')}</td>` +
    `<td valign="top" align="right"><b style="font-size:20pt">PAYSLIP</b><br>${e(mon)}<br><span style="font-size:9pt">Pay period: 1 to ${last} ${e(mon)}</span></td></tr></table>` +
    T([25, 25, 25, 25], bar('EMPLOYEE', 4) + [0, 2, 4, 6].map(i => `<tr>${lab('<span style="color:#555">' + info[i][0] + '</span>')}${lab(e(info[i][1] || '-'))}${lab('<span style="color:#555">' + info[i + 1][0] + '</span>')}${lab(e(info[i + 1][1] || '-'))}</tr>`).join('')) +
    T([25, 25, 25, 25], `<tr><td colspan="2" style="${C};background:#eef3e0"><b>EARNINGS</b></td><td colspan="2" style="${C};background:#eef3e0"><b>DEDUCTIONS</b></td></tr>` +
      Array.from({ length: n }, (_, i) => `<tr>${earn[i] ? lab(earn[i][0]) + amt(m(earn[i][1])) : lab('&nbsp;') + amt('')}${ded[i] ? lab(ded[i][0]) + amt(m(ded[i][1])) : lab('&nbsp;') + amt('')}</tr>`).join('') +
      `<tr>${lab('<b>Gross pay</b>')}${amt('<b>' + m(gross) + '</b>')}${lab('<b>Total deductions</b>')}${amt('<b>' + m(dsum) + '</b>')}</tr>`) +
    T([50, 50], `<tr><td style="${C};background:#eef3e0;font-size:13pt"><b>NET PAY</b></td><td style="${C};background:#eef3e0;font-size:15pt" align="right"><b>${m(gross - dsum)}</b></td></tr>`) +
    grid('EMPLOYER CONTRIBUTIONS (not deducted from pay)', [['EPF (KWSP)', c(p.epfEr)], ['SOCSO (PERKESO)', c(p.socsoEr)], ['EIS (SIP)', c(p.eisEr)], ['Total', c(p.epfEr) + c(p.socsoEr) + c(p.eisEr)]]) +
    grid('YEAR TO DATE ' + e(p.month.slice(0, 4)) + ' (employee)', [['Gross pay', Y(['basic', 'allowance', 'overtime'])], ['EPF', Y(['epfEe'])], ['SOCSO', Y(['socsoEe'])], ['EIS', Y(['eisEe'])], ['PCB', Y(['pcb'])], ['Zakat', Y(['zakat'])],
      ['Net pay', Y(['basic', 'allowance', 'overtime']) - Y(['epfEe', 'socsoEe', 'eisEe', 'pcb', 'zakat', 'deduction'])]]) +
    (p.note ? '<p>' + e(p.note) + '</p>' : '') + '<p style="color:#777;font-size:9pt;margin-top:30px">Computer-generated payslip; no signature required.</p></body></html>';
  const f = monthFolder('Payslips', p.month + '-01').createFile(Utilities.newBlob(html, 'text/html', 'x.html').getAs('application/pdf').setName('Payslip_' + p.month + '_' + String(em.name || '').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '').slice(0, 40) + '.pdf'));
  if (req.share) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (x) {} }
  log(ss, me, String(req.device || ''), 'pdf', 'Payslips', p.id, 'Made payslip ' + p.month + ' ' + (em.name || ''), null, null);
  return { url: f.getUrl() };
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
/* ---------------- bills by email: forward a supplier's bill to you+bills@… ---------------- */
// Run installBillMail() once (it asks for Gmail permission). Every 15 minutes, unread mail sent to the +bills address
// with a PDF or photo becomes a bill waiting for your OK, the file saved in Drive › Bills. Mail with no file is just marked read.
function installBillMail() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'billInbox').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('billInbox').timeBased().everyMinutes(15).create();
  const alias = billAlias(); setSetting('billMail', alias); return 'Forward bills to ' + alias;
}
function plusDays(date, n) { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function billAlias() { return Session.getEffectiveUser().getEmail().replace('@', '+bills@'); }
// "Kedai Ali <ali@x.my>" → { name, email }
function sender(from) { const m = String(from || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/); return m ? { name: m[1].trim() || m[2], email: m[2].trim().toLowerCase() } : { name: String(from).trim(), email: String(from).trim().toLowerCase() }; }
function billInbox() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) return 'busy';
  try {
    const ss = book(), cache = {}, now = new Date().toISOString(), sys = { email: 'email', role: 'owner' }, P = readTable(ss, 'Suppliers', cache), B = readTable(ss, 'Bills', cache);
    const label = GmailApp.getUserLabelByName('Bills added') || GmailApp.createLabel('Bills added');
    let made = 0;
    GmailApp.search('to:' + billAlias() + ' is:unread', 0, 20).forEach(th => { th.getMessages().filter(m => m.isUnread()).forEach(m => {
      const files = m.getAttachments({ includeInlineImages: false }).filter(a => /^(application\/pdf|image\/(jpeg|png|webp))$/.test(a.getContentType()));
      if (files.length) {
        const who = sender(m.getFrom()), date = Utilities.formatDate(m.getDate(), TZ, 'yyyy-MM-dd');
        let sup = P.list.find(x => !x.deletedAt && (String(x.email).toLowerCase() === who.email || String(x.name).toLowerCase() === who.name.toLowerCase()));
        if (!sup) { sup = { id: Utilities.getUuid(), createdAt: now, createdBy: 'email', updatedAt: now, updatedBy: 'email', deletedAt: '', status: 'approved', syncedAt: now, name: who.name.slice(0, 80), email: who.email, terms: 30 }; writeRow(ss, 'Suppliers', P, sup); P.list.push(sup); }
        let read = {}; try { read = typeof Drive === 'undefined' ? {} : ocrBlob(files[0].copyBlob()); } catch (x) {}
        const saved = files.map(a => monthFolder('Bills', date).createFile(a.copyBlob().setName(billName(date, sup.name, a.getName().split('.').pop() || 'pdf'))));
        const last = B.list.filter(b => b.supplierId === sup.id && b.categoryId && !b.deletedAt).sort((a, b) => String(b.billDate).localeCompare(a.billDate))[0];
        const bd = read.date || date, row = { id: Utilities.getUuid(), createdAt: now, createdBy: 'email', updatedAt: now, updatedBy: 'email', deletedAt: '', status: 'pending', syncedAt: now,
          supplierId: sup.id, billDate: bd, dueDate: plusDays(bd, +sup.terms || 30), total: read.amount || 0, paid: 0, docStatus: 'open', categoryId: last ? last.categoryId : '',
          note: ('From email: ' + m.getSubject()).slice(0, 180) + (read.amount ? '' : ' · type the amount') + (saved.length > 1 ? ' · ' + saved.length + ' files in Drive' : ''), fileId: saved[0].getId(), fileUrl: saved[0].getUrl() };
        writeRow(ss, 'Bills', B, row); B.list.push(row);
        log(ss, sys, 'server', 'create', 'Bills', row.id, 'Bill from email: ' + who.name + (read.amount ? ' RM ' + Number(read.amount).toFixed(2) : ''), null, row);
        made++;
      }
      m.markRead();
    }); th.addLabel(label); });
    return 'Bills made: ' + made;
  } finally { lock.releaseLock(); }
}
function installTriggers() {
  const want = { postRecurring: 6, purgeDeleted: 3, dailyDigest: 8, ledgerDaily: 7, queueDaily: 5 };
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() in want || t.getHandlerFunction() === 'pushLedger').forEach(t => ScriptApp.deleteTrigger(t));
  Object.keys(want).forEach(f => ScriptApp.newTrigger(f).timeBased().everyDays(1).atHour(want[f]).inTimezone(TZ).create());
}

/* ---------------- morning email digest (Settings: digestEmail = on) ---------------- */
// The lines of the digest; empty when there is nothing to report, and then no email is sent
function digestLines(d, today) {
  const c = v => Math.round((Number(v) || 0) * 100), rm = cents => 'RM ' + (cents / 100).toFixed(2), on = r => !r.deletedAt && (r.status || 'approved') === 'approved';
  const soon = new Date(Date.parse(today + 'T00:00:00Z') + 3 * 864e5).toISOString().slice(0, 10), L = [];
  d.invoices.filter(i => on(i) && i.docType !== 'credit' && ['sent', 'partPaid'].indexOf(i.docStatus) >= 0 && i.dueDate && i.dueDate < today && !(c(i.retention) > 0 && (i.retentionDue || '') > today && c(i.total) - c(i.paid) <= c(i.retention)))
    .forEach(i => L.push('Overdue invoice ' + i.number + ' · ' + ((d.customers[i.customerId] || {}).name || '') + ' · ' + rm(c(i.total) - c(i.paid)) + ' · due ' + i.dueDate));
  d.bills.filter(b => on(b) && ['open', 'partPaid'].indexOf(b.docStatus) >= 0 && b.dueDate && b.dueDate <= soon)
    .forEach(b => L.push((b.dueDate < today ? 'Overdue bill ' : 'Bill due ') + ((d.suppliers[b.supplierId] || {}).name || '') + ' · ' + rm(c(b.total) - c(b.paid)) + ' · due ' + b.dueDate));
  (d.renewals || []).filter(r => !r.deletedAt && r.dueDate && r.dueDate <= new Date(Date.parse(today + 'T00:00:00Z') + (Number(r.remindDays) || 30) * 864e5).toISOString().slice(0, 10))
    .forEach(r => L.push((r.dueDate < today ? 'Expired: ' : 'Renew soon: ') + r.name + ' · ' + r.dueDate));
  const w = d.txs.filter(t => !t.deletedAt && t.status === 'pending').length + d.bills.filter(b => !b.deletedAt && b.status === 'pending').length;
  if (w) L.push(w + ' entr' + (w === 1 ? 'y is' : 'ies are') + ' waiting for OK');
  return L;
}
function dailyDigest() {
  const s = settings(); if (s.digestEmail !== 'on') return 'off';
  const ss = book(), cache = {}, byId = t => readTable(ss, t, cache).byId, today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const L = digestLines({ invoices: readTable(ss, 'Invoices', cache).list, bills: readTable(ss, 'Bills', cache).list, txs: readTable(ss, 'Transactions', cache).list, renewals: readTable(ss, 'Renewals', cache).list, customers: byId('Customers'), suppliers: byId('Suppliers') }, today);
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
  return { ok: true, fields: ocrBlob(Utilities.newBlob(Utilities.base64Decode(req.data), req.mime, 'ocr.jpg')) };
}
// Drive turns a photo or PDF into text; the receipt reader picks out amount, date and shop
function ocrBlob(blob) {
  const f = Drive.Files.create ? Drive.Files.create({ name: 'ocr-tmp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'en' })
    : Drive.Files.insert({ title: 'ocr-tmp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocr: true, ocrLanguage: 'en' });   // Drive API v2
  try { return parseReceipt(DocumentApp.openById(f.id).getBody().getText()); }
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
    // groups follow the profit-or-loss lines of MFRS 101 / MPERS Section 5; Settings → Categories → + Standard adds the rest
    const seed = [['Sales', 'income', 'revenue'], ['Other income', 'income', 'otherIncome'], ['Stock & materials', 'expense', 'costOfSales'], ['Packaging', 'expense', 'costOfSales'],
      ['Delivery & postage', 'expense', 'selling'], ['Advertising', 'expense', 'selling'], ['Salaries & wages', 'expense', 'admin'], ['Rent', 'expense', 'admin'], ['Utilities', 'expense', 'admin'],
      ['Phone & internet', 'expense', 'admin'], ['Software & apps', 'expense', 'admin'], ['Transport & fuel', 'expense', 'admin'], ['Bank fees', 'expense', 'admin'], ['Loan interest', 'expense', 'finance'], ['Other expenses', 'expense', 'other']];
    seed.forEach(s => cats.appendRow(cols('Categories').map(k => ({ id: Utilities.getUuid(), createdAt: now, createdBy: me, updatedAt: now, updatedBy: me, status: 'approved', syncedAt: now, name: s[0], kind: s[1], group: s[2] })[k] || '')));
  }
  const st = ss.getSheetByName('Settings');
  if (st.getLastRow() < 2) [['businessName', 'My Business'], ['invoicePrefix', 'INV-'], ['nextInvoiceNo', 1], ['defaultTerms', 14], ['approvalMode', 'partnerNeedsOwner'], ['taxRate', ''], ['digestEmail', 'off'], ['theme', 'dark']].forEach(r => st.appendRow(r));
  const have = settings();   // keys added in later phases, without touching ones already set
  if (have.approvalMode === 'partnerNeedsOwner' && !('framework' in have)) setSetting('approvalMode', 'overBudget');   // the rule you chose: only over-budget spend needs OK
  [['quotePrefix', 'QUO-'], ['nextQuoteNo', 1], ['businessType', 'sole'], ['fyEnd', '12-31'], ['framework', 'mpers'], ['eclRates', '0,1,5,20,50'], ['transitionDate', '']].forEach(r => { if (!(r[0] in have)) st.appendRow(r); });
  const m = ss.getSheetByName('Members');
  if (m.getLastRow() < 2) m.appendRow([Session.getEffectiveUser().getEmail(), 'Owner', 'owner', true]);
  ['Receipts', 'Invoices', 'Bills', 'Branding', 'Statements'].forEach(n => { const r = DriveApp.getFolderById(prop('ROOT_FOLDER_ID')); if (!r.getFoldersByName(n).hasNext()) r.createFolder(n); });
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
  a(sender('"Kedai Ali" <Ali@X.my>').email === 'ali@x.my' && sender('Kedai Ali <a@x.my>').name === 'Kedai Ali' && sender('b@y.my').email === 'b@y.my', 'email sender');
  a(plusDays('2026-12-15', 30) === '2027-01-14', 'due date from terms');
  st = docState({ discount: 15, currency: 'USD', fxRate: '4.5', docStatus: 'sent' }, [{ amount: 100, taxRate: 8 }, { amount: 50, taxRate: 0 }], [], false);
  a(st.subtotal === 150 && st.fxTotal === 142.2 && st.total === 639.9 && st.tax === 32.4, 'SST after discount, USD invoice kept in RM');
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
  const DR = digestLines({ invoices: [{ number: 'INV-3', docStatus: 'partPaid', total: 1000, paid: 950, dueDate: '2026-11-01', retention: 50, retentionDue: '2027-05-01' }], bills: [], txs: [], customers: {}, suppliers: {},
    renewals: [{ name: 'SSM', dueDate: '2026-12-30', remindDays: 30 }, { name: 'Insurance', dueDate: '2027-06-01' }] }, '2026-12-09');
  a(DR.length === 1 && DR[0] === 'Renew soon: SSM · 2026-12-30', 'retention held back is not overdue; renewals inside their reminder window');
  testParseReceipt();
  a(isLocked({ lockedAt: '2026-12-01T00:00Z' }) && !isLocked({ lockedAt: '2026-12-01T00:00Z', unlockedAt: '2026-12-02T00:00Z' }) && isLocked({ lockedAt: '2026-12-03T00:00Z', unlockedAt: '2026-12-02T00:00Z' }), 'lock, unlock, lock again');
  const lt = ledgerTx({ id: 'x1', kind: 'ownerDraw', amount: 500, date: '2026-12-01' }, 'A', '', 'Kedai', 9);
  a(lt.id === 'biz-x1' && lt.amt === 500 && lt.acc === 'A' && lt.u === 9 && ledgerTx({ id: 'x', kind: 'ownerCapital', amount: 2 }, 'A').amt === -2, 'drawings go into personal, capital comes out');
  a(ledgerTag({ id: 'x', updatedAt: 'u1' }) === 'biz-x|u1' && ledgerTag({ id: 'x', deletedAt: 'd', ledgerRef: 'biz-x|u1' }) === 'gone' && ledgerTag({ id: 'x', status: 'pending' }) === '', 'ledger tags');
  const SR = statementRows([{ id: 'i1', number: 'INV-1', issueDate: '2026-10-01', total: 100, docStatus: 'sent' }, { id: 'i2', number: 'INV-2', issueDate: '2026-11-05', total: 50, docStatus: 'sent' }, { id: 'i3', issueDate: '2026-11-06', total: 9, docStatus: 'draft' }],
    [{ amount: 30, date: '2026-10-20' }, { amount: 100, date: '2026-11-10' }], '2026-11-01', '2026-11-30');
  a(SR.open === 7000 && SR.rows.length === 2 && SR.rows[1].bal === 2000 && SR.close === 2000, 'customer statement');
  const SU = summaryOf({ accounts: [{ id: 'b', type: 'bank', openingBalance: 100 }, { id: 'l', type: 'loan', openingBalance: -50 }], txs: [{ kind: 'income', amount: 20, accountId: 'b', date: '2026-12-02' }, { kind: 'expense', amount: 5, accountId: 'b', status: 'pending' }, { kind: 'transfer', amount: 10, accountId: 'b', toAccountId: 'l' }],
    invoices: [{ docStatus: 'sent', total: 80, paid: 30, dueDate: '2026-12-01', issueDate: '2026-12-01' }], bills: [], targets: [{ type: 'sales', month: '2026-12', amount: 200 }], tables: [[{ syncedAt: 'z' }]] }, '2026-12-09');
  a(SU.cash === 110 && SU.toCollect === 50 && SU.overdueCount === 1 && SU.pendingApprovals === 1 && SU.salesGoalPct === 50 && SU.lastSync === 'z', 'summary ' + JSON.stringify(SU));
  const S2 = summaryOf({ accounts: [{ id: 'b', type: 'bank', openingBalance: 1000 }, { id: 'r', type: 'taxReserve', openingBalance: 40 }],
    txs: [{ kind: 'expense', amount: 100, accountId: 'b', date: '2026-12-03' }, { kind: 'expense', amount: 60, accountId: 'b', date: '2026-12-04', billId: 'B1' }, { kind: 'ownerDraw', amount: 200, accountId: 'b', date: '2026-12-05', partyId: 'me@x.com' }, { kind: 'ownerDraw', amount: 99, accountId: 'b', date: '2026-12-05', partyId: 'p@x.com' }],
    invoices: [{ docStatus: 'sent', number: 'INV-1', customerId: 'c', total: 300, paid: 0, dueDate: '2026-12-20', issueDate: '2026-12-01' }],
    bills: [{ id: 'B1', docStatus: 'partPaid', supplierId: 's', total: 160, paid: 60, billDate: '2026-12-02', dueDate: '2026-12-12' }], targets: [], tables: [],
    recurring: [{ kind: 'expense', amount: 50, frequency: 'monthly', nextDate: '2026-12-25' }], closes: [{ month: '2026-10', lockedAt: 't1' }, { month: '2026-11', lockedAt: 't1', unlockedAt: 't2' }],
    customers: { c: 'Ali' }, suppliers: { s: 'TNB' }, owner: { email: 'me@x.com', share: 50 }, taxRate: '24' }, '2026-12-09');
  a(S2.cash === 541 && S2.billsDueCount === 1 && S2.billsDueAmount === 100 && S2.month.costs === 260 && S2.month.sales === 300 && S2.month.net === 40, 'summary month ' + JSON.stringify(S2));
  a(S2.forecast.d30 === 541 + 300 - 100 - 50 && S2.forecast.d60 === S2.forecast.d30 - 50 && S2.tax.rate === 24 && S2.tax.reserve === 40, 'summary forecast ' + JSON.stringify(S2.forecast));
  a(S2.close.lastLocked === '2026-10' && S2.close.prevMonth === '2026-11' && S2.owner.drawingsMonth === 200 && S2.owner.myShare === 370.5 && S2.due.length === 2 && S2.due[0].text === 'Bill · TNB', 'summary owner ' + JSON.stringify(S2));
  // Queue link: lines that add up are kept, otherwise one line; formulas from the public are defused; invoice ends up paid
  const QO = { id: 'AB12CD', date: '2026-12-10', total: 20.5, name: '=HYPERLINK("x")', phone: '+60 12-345 6789', note: 'no ice', summary: '2× Nasi, 1× Teh', lines: [{ desc: 'Nasi', qty: 2, unitPrice: 9 }, { desc: '@Teh', qty: 1, unitPrice: 2.5 }] };
  let QR = queueRows(QO, 'acc', 'cu', 'sales', 'INV-0007', 'now');
  a(QR.inv.id === 'queue-AB12CD' && QR.pay.id === 'queue-AB12CD-pay' && QR.lines.length === 2 && QR.lines[1].description === 'Teh' && QR.pay.shop === 'HYPERLINK("x")', 'queue rows ' + JSON.stringify(QR.lines));
  st = docState(QR.inv, QR.lines, [QR.pay], false); a(st.total === 20.5 && st.paid === 20.5 && st.docStatus === 'paid', 'queue invoice is paid ' + JSON.stringify(st));
  QR = queueRows(Object.assign({}, QO, { total: 21 }), 'acc', 'cu', 'sales', 'INV-0008', 'now');
  a(QR.lines.length === 1 && QR.lines[0].amount === 21 && QR.lines[0].description === '2× Nasi, 1× Teh' && docState(QR.inv, QR.lines, [QR.pay], false).docStatus === 'paid', 'lines that do not add up become one line');
  a(qOk(QO) && !qOk(Object.assign({}, QO, { id: 'a/b' })) && !qOk(Object.assign({}, QO, { total: 0 })) && !qOk(Object.assign({}, QO, { date: '10/12/2026' })), 'queue order checks');
  return 'All core tests passed';
}
