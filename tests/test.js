// Run: node tests/test.js — checks the money maths in index.html and the sync rules in Code.gs.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');

// 1. index.html core block
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const core = html.match(/<script id="core">([\s\S]*?)<\/script>/)[1];
const A = {}; vm.runInNewContext(core + ';Object.assign(out,{toCents,fmt,balance,monthTotals,byCategory,addMonths})', { out: A });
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

// 2. Code.gs pure parts, with tiny stand-ins for Apps Script services
const gs = fs.readFileSync(path.join(root, 'apps-script', 'Code.gs'), 'utf8');
const ctx = { Utilities: { formatDate: () => '2026-12-06' } };
vm.runInNewContext(gs, ctx);
assert.strictEqual(vm.runInContext('testCore()', ctx), 'All core tests passed');
console.log('All tests passed');
