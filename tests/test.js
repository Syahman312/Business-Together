// Run: node tests/test.js — checks the money maths in index.html and the sync rules in Code.gs.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');

// 1. index.html core block
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const core = html.match(/<script id="core">([\s\S]*?)<\/script>/)[1];
const A = {}; vm.runInNewContext(core + ';Object.assign(out,{toCents,fmt,balance,monthTotals,byCategory,addMonths,docState,lineAmount,isOverdue,billState,splitYear,budgetTone,daysLeft})', { out: A });
assert.strictEqual(A.toCents(0.1) + A.toCents(0.2), 30, 'cents avoid float error');
assert.strictEqual(A.fmt(18420), 'RM 18,420.00');
assert.strictEqual(A.fmt(-5.5), '-RM 5.50');
assert.strictEqual(A.addMonths('2026-01', -1), '2025-12');
const T = [
  { kind: 'income', amount: 1000, accountId: 'b', date: '2026-12-01' },
  { kind: 'expense', amount: 380.1, accountId: 'b', date: '2026-12-04', categoryId: 'stock' },
  { kind: 'expense', amount: 19.9, accountId: 'b', date: '2026-12-05', categoryId: 'rent' },
  { kind: 'expense', amount: 50, accountId: 'b', date: '2026-12-05', deletedAt: '2026-12-06' },   // deleted: ignored
  { kind: 'expense', amount: 70, accountId: 'b', date: '2026-12-05', status: 'pending' },        // waiting for OK: ignored
  { kind: 'transfer', amount: 100, accountId: 'b', toAccountId: 't', date: '2026-12-06' },       // not profit
  { kind: 'ownerDraw', amount: 200, accountId: 'b', date: '2026-12-06' },                        // not profit
];
const m = A.monthTotals(T, '2026-12');
assert.deepStrictEqual([m.revenue, m.expenses, m.net], [1000, 400, 600], 'P&L: net = revenue - expenses');
assert.strictEqual(A.balance({ id: 'b', openingBalance: 500 }, T), 500 + 1000 - 400 - 100 - 200);
assert.strictEqual(A.balance({ id: 't', openingBalance: 0 }, T), 100, 'transfer lands in the other account');
assert.strictEqual(A.byCategory(T, '2026-12', 'expense')[0].id, 'stock');

// sales: accrual revenue, payments are not revenue twice, invoice maths
const INV = [{ id: 'i1', issueDate: '2026-12-02', total: 500, docStatus: 'sent' }, { id: 'i2', issueDate: '2026-12-03', total: 99, docStatus: 'draft' }, { id: 'i3', issueDate: '2026-12-03', total: 70, docStatus: 'void' }];
const T2 = T.concat([{ kind: 'income', amount: 200, accountId: 'b', date: '2026-12-09', invoiceId: 'i1' }]);
assert.strictEqual(A.monthTotals(T2, '2026-12', INV).revenue, 1500, 'invoice counts when issued; its payment, drafts and voids do not');
assert.strictEqual(A.balance({ id: 'b', openingBalance: 500 }, T2), 1000, 'payment still moves cash');
assert.strictEqual(A.lineAmount(3, 19.99), 59.97); assert.strictEqual(A.lineAmount(0.5, 0.15), 0.08);
let d = A.docState({ discount: 10, docStatus: 'sent' }, [{ amount: 100.1 }, { amount: 0.2 }, { amount: 5, deletedAt: 'x' }], [{ amount: 40 }]);
assert.deepStrictEqual([d.total, d.paid, d.balance, d.docStatus], [90.3, 40, 50.3, 'partPaid']);
assert.strictEqual(A.docState({ docStatus: 'sent' }, [{ amount: 10 }], [{ amount: 10 }]).docStatus, 'paid');
assert.ok(A.isOverdue('sent', '2026-12-01', '2026-12-06') && !A.isOverdue('paid', '2026-12-01', '2026-12-06'));

// bills: accrual expense on bill date, the payment is not counted twice; budgets
const BILLS = [{ id: 'b1', billDate: '2026-12-02', total: 300, categoryId: 'rent', docStatus: 'open' }, { id: 'b2', billDate: '2026-12-02', total: 999, docStatus: 'void' }];
const T3 = T.concat([{ kind: 'expense', amount: 300, accountId: 'b', date: '2026-12-10', billId: 'b1', categoryId: 'rent' }]);
assert.strictEqual(A.monthTotals(T3, '2026-12', [], BILLS).expenses, 700, 'bill counts once, on its date; void bill ignored');
assert.strictEqual(A.byCategory(T3, '2026-12', 'expense', BILLS).find(c => c.id === 'rent').total, 319.9);
assert.strictEqual(A.balance({ id: 'b', openingBalance: 500 }, T3), 500 + 1000 - 400 - 100 - 200 - 300, 'bill payment moves cash');
assert.deepStrictEqual([A.billState({ total: 300 }, [{ amount: 100 }]).docStatus, A.billState({ total: 300 }, [{ amount: 300 }]).docStatus], ['partPaid', 'paid']);
const sp = A.splitYear(1000);
assert.strictEqual(sp.reduce((a, v) => a + Math.round(v * 100), 0), 100000, 'months add up to the year'); assert.deepStrictEqual([sp[0], sp[11]], [83.34, 83.33]);
assert.deepStrictEqual([A.budgetTone(84.9), A.budgetTone(85), A.budgetTone(100)], ['lime', 'amber', 'coral']);
assert.deepStrictEqual([A.daysLeft('2026-12', '2026-12-06'), A.daysLeft('2027-02', '2026-12-06'), A.daysLeft('2026-11', '2026-12-06')], [26, 28, 0]);

// 2. Code.gs pure parts, with tiny stand-ins for Apps Script services
const gs = fs.readFileSync(path.join(root, 'apps-script', 'Code.gs'), 'utf8');
const ctx = { Utilities: { formatDate: () => '2026-12-06' } };
vm.runInNewContext(gs, ctx);
assert.strictEqual(vm.runInContext('testCore()', ctx), 'All core tests passed');
console.log('All tests passed');
