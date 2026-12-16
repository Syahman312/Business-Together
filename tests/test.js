// Run: node tests/test.js — checks the money maths in index.html and the sync rules in Code.gs.
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');

// 1. index.html core block
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const core = html.match(/<script id="core">([\s\S]*?)<\/script>/)[1];
const A = {}; vm.runInNewContext(core + ';Object.assign(out,{toCents,fmt,balance,monthTotals,byCategory,addMonths,docState,lineAmount,isOverdue,billState,splitYear,budgetTone,daysLeft,periodOf,prevPeriod,depTo,leaseRows,leaseAt,profitLoss,position,cashFlow,partnerSplit,provisionAt,caFor,taxIndividual,taxSme,forecast,parseBankCsv,matchBank,niceMax,kfmt,owedAt,guessCat,ruleCat,parsePayoutCsv,leaveEntitlement,nextYear,stmtClosing,reconcile,cp8dLine,retireDate,loanRows,priceFor,projectTotals,stockLevels,workValue,payCalc,pcbMtd})', { out: A });
assert.strictEqual(A.toCents(0.1) + A.toCents(0.2), 30, 'cents avoid float error');
assert.strictEqual(A.fmt(18420), 'RM 18,420.00');
assert.strictEqual(A.fmt(-5.5), '-RM 5.50');
assert.strictEqual(A.addMonths('2026-01', -1), '2025-12');
{ const X = [{ kind: 'expense', shop: 'Tesco ', categoryId: 'old', date: '2026-01-01' }, { kind: 'expense', shop: 'tesco', categoryId: 'new', date: '2026-02-01' }, { kind: 'expense', shop: 'Tesco', categoryId: 'gone', date: '2026-03-01', deletedAt: 'x' }];
  assert.deepStrictEqual([A.guessCat(X, [], 'TESCO'), A.guessCat(X, [], 'Giant'), A.guessCat([], [{ supplierId: 's1', categoryId: 'c1', billDate: '2026-01-01' }], '', 's1')], ['new', '', 'c1'], 'learn the category from the newest entry'); }
assert.deepStrictEqual([A.niceMax(0), A.niceMax(730), A.niceMax(1800), A.niceMax(2100), A.niceMax(4100), A.niceMax(6000)], [0, 1000, 2000, 2500, 5000, 10000], 'chart scale');
assert.deepStrictEqual([A.kfmt(0), A.kfmt(99900), A.kfmt(-1250000), A.kfmt(250000000)], ['0', '999', '-12.5k', '2.5M'], 'chart labels');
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

const J = x => JSON.parse(JSON.stringify(x));
// reports: the balance sheet balances and the cash flow ties, under MPERS and MFRS
assert.deepStrictEqual(J(A.periodOf('year', '2026-05-10', '06-30')), { from: '2025-07-01', to: '2026-06-30', label: 'FY 2026' });
assert.deepStrictEqual(J(A.periodOf('year', '2026-12-06', '12-31')), { from: '2026-01-01', to: '2026-12-31', label: 'FY 2026' });
assert.deepStrictEqual(J(A.periodOf('quarter', '2026-11-03')), { from: '2026-10-01', to: '2026-12-31', label: '2026 Q4' });
assert.deepStrictEqual(J(A.prevPeriod(A.periodOf('month', '2026-03-15'), 'month')), { from: '2026-02-01', to: '2026-02-28', label: '2026-02' });
const AST = { cost: 1200, residual: 0, lifeMonths: 12, purchaseDate: '2026-01-15' };
assert.deepStrictEqual([A.depTo(AST, '2026-01-31'), A.depTo(AST, '2026-12-31'), A.depTo(AST, '2027-06-30'), A.depTo(AST, '2025-12-31')], [10000, 120000, 120000, 0]);
const LS = A.leaseRows({ startDate: '2026-01-01', endDate: '2026-12-31', monthlyPayment: 1000, rate: 6 });
assert.strictEqual(LS.L0, 1161893, 'lease liability = PV of 12 × RM 1,000 at 6%'); assert.strictEqual(LS.rows[11].closing, 0, 'lease paid off');
assert.strictEqual(LS.rows.reduce((s, r) => s + r.interest, 0), 1200000 - 1161893, 'interest = payments - PV');
const D = { cats: { sales: { name: 'Sales' }, oth: { name: 'Interest received' }, rent: { name: 'Rent', group: 'opex' }, stock: { name: 'Stock', group: 'costOfSales' }, fin: { name: 'Loan interest', group: 'finance' }, tx: { name: 'Zakat', group: 'tax' } },
  eclRates: '0,1,5,20,50',
  accounts: [{ id: 'bank', type: 'bank', openingBalance: 10000 }, { id: 'cash', type: 'cash', openingBalance: 500 }, { id: 'card', type: 'card', openingBalance: 0 }, { id: 'loan', type: 'loan', openingBalance: -20000 }],
  invoices: [{ id: 'i1', issueDate: '2026-02-01', dueDate: '2026-02-15', total: 5000, docStatus: 'sent' }, { id: 'i2', issueDate: '2026-03-01', dueDate: '2026-03-31', total: 800, docStatus: 'sent', doubtful: 'true' }, { id: 'i3', issueDate: '2026-03-01', total: 99, docStatus: 'draft' }],
  bills: [{ id: 'b1', billDate: '2026-02-03', dueDate: '2026-03-03', total: 2000, categoryId: 'stock' }, { id: 'b2', billDate: '2026-02-03', total: 50, categoryId: 'rent', status: 'pending' }],
  txs: [
    { kind: 'income', amount: 3000, accountId: 'bank', date: '2026-02-20', invoiceId: 'i1' },
    { kind: 'income', amount: 250, accountId: 'cash', date: '2026-02-21', categoryId: 'sales' },
    { kind: 'income', amount: 12.5, accountId: 'bank', date: '2026-02-28', categoryId: 'oth' },
    { kind: 'expense', amount: 1500, accountId: 'bank', date: '2026-03-03', billId: 'b1', categoryId: 'stock' },
    { kind: 'expense', amount: 1000, accountId: 'bank', date: '2026-02-01', categoryId: 'rent' }, { kind: 'expense', amount: 1000, accountId: 'bank', date: '2026-03-01', categoryId: 'rent' },
    { kind: 'expense', amount: 333.33, accountId: 'card', date: '2026-02-10', categoryId: 'rent' },
    { kind: 'transfer', amount: 200, accountId: 'bank', toAccountId: 'card', date: '2026-02-25' },
    { kind: 'transfer', amount: 5000, accountId: 'loan', toAccountId: 'bank', date: '2026-02-02' }, { kind: 'transfer', amount: 400, accountId: 'bank', toAccountId: 'loan', date: '2026-03-02' },
    { kind: 'expense', amount: 80, accountId: 'bank', date: '2026-03-02', categoryId: 'fin' }, { kind: 'expense', amount: 100, accountId: 'bank', date: '2026-03-05', categoryId: 'tx' },
    { kind: 'ownerCapital', amount: 2000, accountId: 'bank', date: '2026-01-05', partyId: 'w@x' }, { kind: 'ownerDraw', amount: 700, accountId: 'cash', date: '2026-03-10', partyId: 'o@x' },
    { kind: 'assetBuy', amount: 1200, accountId: 'bank', date: '2026-01-15', assetId: 'a1' }, { kind: 'assetSell', amount: 900, accountId: 'bank', date: '2026-03-20', assetId: 'a1' },
    { kind: 'expense', amount: 9999, accountId: 'bank', date: '2026-02-05', categoryId: 'rent', status: 'pending' }, { kind: 'income', amount: 9999, accountId: 'bank', date: '2026-02-05', deletedAt: 'x' },
  ],
  assets: [Object.assign({ id: 'a1', accountId: 'bank', disposalDate: '2026-03-20', disposalAmount: 900, disposalAccountId: 'bank' }, AST), { id: 'a2', cost: 3000, lifeMonths: 36, residual: 600, purchaseDate: '2025-06-01' }],
  leases: [{ id: 'l1', startDate: '2026-02-01', endDate: '2027-01-31', monthlyPayment: 1000, rate: 6, categoryId: 'rent' }],
  members: [{ email: 'o@x', name: 'O', share: 60 }, { email: 'w@x', name: 'W', share: 40 }],
};
for (const fw of ['mpers', 'mfrs']) for (const d of ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-15', '2026-03-31', '2026-12-31']) {
  const P = A.position(D, d, fw); assert.strictEqual(P.diff, 0, `balance sheet balances (${fw} ${d}): ${JSON.stringify(P)}`);
}
for (const fw of ['mpers', 'mfrs']) { const cf = A.cashFlow(D, '2026-01-01', '2026-03-31', fw); assert.strictEqual(cf.check, 0, 'cash flow ties ' + fw + JSON.stringify(cf)); }
const pl = A.profitLoss(D, '2026-01-01', '2026-03-31', 'mpers');
assert.deepStrictEqual([pl.revenue, pl.cos, pl.otherIncome, pl.finance, pl.tax, pl.impair, pl.dep], [605000, 200000, 1250, 8000, 10000, 80000, 30000 + 20000], 'P&L lines (cents)');
assert.strictEqual(pl.disposal, 90000 - (120000 - 30000), 'disposal at book value: no gain');
assert.strictEqual(pl.fn.selling + pl.fn.admin + pl.fn.opex + pl.fn.other, pl.opexTotal, 'expenses by function add up to the same total as by nature');
{ const G = JSON.parse(JSON.stringify(D)); G.cats.rent.group = 'admin'; G.cats.oth.group = 'revenue';
  const g = A.profitLoss(G, '2026-01-01', '2026-03-31', 'mpers');
  { const F = JSON.parse(JSON.stringify(D)); F.cats.oth.group = 'financeIncome'; const f = A.profitLoss(F, '2026-01-01', '2026-03-31', 'mpers');
    assert.deepStrictEqual([f.finIncome, f.otherIncome, f.netFinance, f.pbt], [pl.otherIncome, 0, pl.finance - pl.otherIncome, pl.pbt], 'interest earned nets off finance costs; profit unchanged'); }
  assert.deepStrictEqual([g.fn.admin - pl.fn.admin, pl.fn.opex - g.fn.opex, g.revenue - pl.revenue, pl.otherIncome - g.otherIncome, g.pbt], [pl.opex.Rent, pl.opex.Rent, pl.otherIncome, pl.otherIncome, pl.pbt], 'regrouping moves lines, not profit'); }
const plm = A.profitLoss(D, '2026-01-01', '2026-03-31', 'mfrs'), rows = A.leaseRows(D.leases[0]).rows.slice(0, 2);
assert.strictEqual(plm.opex.Rent - pl.opex.Rent, -200000, 'MFRS: lease payments leave rent');
assert.strictEqual(plm.finance - pl.finance, rows[0].interest + rows[1].interest, 'MFRS: lease interest is a finance cost');
assert.ok(plm.impair > pl.impair, 'MFRS adds expected credit loss on overdue invoices');
// credit note on i1 (RM 300), RM 100 of it used on i2, RM 50 refunded; a debit note adds RM 40
{ const D2 = Object.assign({}, D, { invoices: D.invoices.concat([{ id: 'cn1', docType: 'credit', refId: 'i1', issueDate: '2026-03-05', total: 300, docStatus: 'sent' }, { id: 'dn1', docType: 'debit', issueDate: '2026-03-06', dueDate: '2026-03-20', total: 40, docStatus: 'sent' }]),
    txs: D.txs.concat([{ kind: 'credit', amount: 100, invoiceId: 'i2', creditId: 'cn1', date: '2026-03-07' }, { kind: 'refund', amount: 50, accountId: 'bank', creditId: 'cn1', date: '2026-03-08' }]) });
  for (const fw of ['mpers', 'mfrs']) for (const d of ['2026-03-05', '2026-03-07', '2026-03-31']) assert.strictEqual(A.position(D2, d, fw).diff, 0, 'balances with credit and debit notes ' + fw + d);
  assert.strictEqual(A.profitLoss(D2, '2026-01-01', '2026-03-31', 'mpers').revenue, pl.revenue - 30000 + 4000, 'credit note takes away, debit note adds');
  const ar = A.owedAt(D2, '2026-03-31').ar, bal = id => (ar.find(x => x.doc.id === id) || {}).bal || 0;
  assert.deepStrictEqual([bal('cn1'), bal('i2'), bal('dn1')], [-15000, 70000, 4000], 'credit left is owed back; used credit pays i2');
  const cf = A.cashFlow(D2, '2026-01-01', '2026-03-31', 'mpers'); assert.strictEqual(cf.check, 0); assert.strictEqual(cf.customers, A.cashFlow(D, '2026-01-01', '2026-03-31', 'mpers').customers - 5000, 'refund is money back to customers');
  assert.strictEqual(A.monthTotals(D2.txs, '2026-03', D2.invoices).revenue, 800 - 300 + 40);
}
{ const DP = Object.assign({}, D, { invoices: [{ id: 'p1', issueDate: '2026-02-01', total: 900, docStatus: 'sent', project: 'Wedding' }, { id: 'p2', docType: 'credit', issueDate: '2026-02-02', total: 100, docStatus: 'sent', project: 'Wedding' }],
    txs: [{ kind: 'expense', amount: 300, date: '2026-02-03', project: 'Wedding ' }, { kind: 'expense', amount: 50, date: '2026-02-03', project: 'Wedding', status: 'pending' }], bills: [{ id: 'bp', billDate: '2026-02-04', total: 200, project: 'Stall' }] });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(A.projectTotals(DP, '2026-01-01', '2026-12-31'))), [{ name: 'Wedding', income: 80000, costs: 30000, profit: 50000 }, { name: 'Stall', income: 0, costs: 20000, profit: -20000 }], 'project profit'); }
{ const K = { items: [{ id: 'a', trackStock: 'true', openingQty: 10, costPrice: 2 }, { id: 'b', trackStock: 'false', openingQty: 5 }],
    moves: [{ itemId: 'a', date: '2026-02-01', qty: 10, unitCost: 4 }, { itemId: 'a', date: '2026-02-02', qty: -1, unitCost: '' }, { itemId: 'a', date: '2026-02-03', qty: 50, deletedAt: 'x' }],
    invoices: [{ id: 'i', docStatus: 'sent', issueDate: '2026-03-01' }, { id: 'c', docType: 'credit', docStatus: 'sent', issueDate: '2026-03-02' }, { id: 'd', docStatus: 'draft', issueDate: '2026-03-01' }],
    lines: [{ invoiceId: 'i', itemId: 'a', qty: 6 }, { invoiceId: 'c', itemId: 'a', qty: 2 }, { invoiceId: 'd', itemId: 'a', qty: 9 }, { invoiceId: 'i', itemId: 'b', qty: 1 }] };
  assert.deepStrictEqual(J(A.stockLevels(K)), { a: { qty: 15, avg: 300, value: 4500 } }, 'stock: 10 + 10 − 1 − 6 sold + 2 returned; draft ignored; avg cost RM 3');
  assert.strictEqual(A.stockLevels(K, '2026-02-15').a.qty, 19, 'stock as at a date'); }
{ const cats = [{ id: 'tr', name: 'Transport', kind: 'expense' }, { id: 'ut', name: 'Utilities', kind: 'expense' }, { id: 'sa', name: 'Sales', kind: 'income' }], R = 'grab = Transport\nTNB = utilities\nbad line\nshopee = Sales\nx = Nope';
  assert.deepStrictEqual(['GRAB*RIDE 123', 'tnb bill', 'SHOPEE PAY', 'SHOPEE PAY', 'x', 'kfc'].map((t, i) => A.ruleCat(R, t, cats, i === 2 ? 'income' : 'expense')), ['tr', 'ut', 'sa', '', '', ''], 'bank rules: word in text, case ignored, kind and unknown names respected'); }
{ const st = A.docState({ discount: 15, currency: 'USD', fxRate: '4.5', docStatus: 'sent' }, [{ amount: 100, taxRate: 8 }, { amount: 50, taxRate: 0 }], [{ amount: 639.9 }]);
  assert.deepStrictEqual([st.subtotal, st.docTax, st.fxTotal, st.total, st.tax, st.docStatus], [150, 7.2, 142.2, 639.9, 32.4, 'paid'], 'SST after discount; USD invoice kept in RM, same as Code.gs');
  const DS = Object.assign({}, D, { invoices: D.invoices.concat([{ id: 's1', issueDate: '2026-03-10', total: 108, tax: 8, docStatus: 'sent' }]), cats: Object.assign({}, D.cats, { sp: { id: 'sp', name: 'SST payment', kind: 'expense', group: 'sst' } }),
    txs: D.txs.concat([{ kind: 'expense', amount: 5, categoryId: 'sp', accountId: 'bank', date: '2026-03-20' }]) });
  const p0 = A.profitLoss(D, '2026-01-01', '2026-03-31', 'mpers'), p1 = A.profitLoss(DS, '2026-01-01', '2026-03-31', 'mpers'), b1 = A.position(DS, '2026-03-31', 'mpers');
  assert.deepStrictEqual([p1.revenue - p0.revenue, p1.profit - p0.profit, b1.sst, b1.diff], [10000, 10000, 300, 0], 'SST is not revenue; paying Customs is not an expense; still balances'); }
{ const sh = A.parsePayoutCsv('Order ID,Order Creation Date,Payout Completed Date,Original Price,Total Released Amount (RM)\nA1,2026-12-01 10:00,2026-12-05,100.00,88.50\nA2,2026-12-01 11:00,2026-12-05,50.00,44.00\nA3,2026-12-02,06/12/2026,20.00,17.60\n,,,,\n');
  assert.deepStrictEqual(J(sh.days), [{ date: '2026-12-05', gross: 15000, net: 13250, orders: 2, fees: 1750 }, { date: '2026-12-06', gross: 2000, net: 1760, orders: 1, fees: 240 }], 'Shopee payout: per payout day, fees = sales − paid out');
  const tt = A.parsePayoutCsv('Order/adjustment ID,Order settled time,Total settlement amount,Total revenue\nX,2026/12/03 09:00,"1,170.00","1,300.00"');
  assert.deepStrictEqual([tt.cols.date, tt.days[0].gross, tt.days[0].fees], ['Order settled time', 130000, 13000], 'TikTok-style columns');
  const lz = A.parsePayoutCsv('Transaction Date,Fee Name,Amount\n04 Dec 2026,Item Price Credit,200.00\n04 Dec 2026,Commission,-8.00\n04 Dec 2026,Payment Fee,-4.00');
  assert.deepStrictEqual([lz.days[0].gross, lz.days[0].net, lz.days[0].fees], [20000, 18800, 1200], 'Lazada-style signed amounts');
  assert.throws(() => A.parsePayoutCsv('a,b\n1,2'), /header row/); }
assert.deepStrictEqual(['2026-07-15', '2024-01-01', '2023-06-01', '2021-01-01', '2020-03-01', '2027-01-01'].map(d => A.leaveEntitlement(d, 2026).annual), [4, 12, 12, 16, 16, 0], 'annual leave: part first year, then 8 / 12 / 16 by years of service');
assert.deepStrictEqual(J(A.leaveEntitlement('2019-01-01', 2026)), { annual: 16, sick: 22, hospital: 60 }, 'sick and hospital leave');
{ const hp = A.loanRows({ loanAmount: 50000, loanRate: 3, loanMonths: 60, loanMethod: 'flat' }), tl = A.loanRows({ loanAmount: 100000, loanRate: 6, loanMonths: 12, loanMethod: 'reducing' });
  const sum = (R, k) => R.reduce((a, r) => a + r[k], 0);
  assert.deepStrictEqual([sum(hp, 'interest'), sum(hp, 'principal'), hp[59].balance, hp[0].interest > hp[59].interest, hp[0].payment], [750000, 5000000, 0, true, 95833], 'HP flat rate: RM 7,500 interest, Rule of 78 front-loaded');
  assert.deepStrictEqual([tl[0].payment, tl[0].interest, sum(tl, 'principal'), tl[11].balance], [860664, 50000, 10000000, 0], 'term loan: equal payments, interest on balance'); }
assert.deepStrictEqual(J(A.priceFor({ cost: 20, feePct: 15, fixed: 1, marginPct: 20 })), { price: 3231, fees: 585, profit: 646 }, 'price after fees and margin');
assert.strictEqual(A.priceFor({ cost: 20, feePct: 60, marginPct: 40 }), null, 'impossible margin');
{ // bank reconciliation: running balance, cleared entries not matched again, the difference explained
  const asc = [{ date: '2026-11-01', amt: -5000, bal: 95000 }, { date: '2026-11-03', amt: 20000, bal: 115000 }];
  assert.strictEqual(A.stmtClosing(asc), 115000, 'closing balance, oldest first'); assert.strictEqual(A.stmtClosing(asc.slice().reverse()), 115000, 'closing balance, newest first'); assert.strictEqual(A.stmtClosing([{ date: '2026-11-01', amt: 1 }]), null, 'no balance column');
  const acc = { id: 'b', openingBalance: 1000 }, T = [{ id: 'x1', kind: 'expense', amount: 50, accountId: 'b', date: '2026-11-02' }, { id: 'x2', kind: 'expense', amount: 30, accountId: 'b', date: '2026-11-02' },
    { id: 'x3', kind: 'expense', amount: 50, accountId: 'b', date: '2026-10-31', clearedAt: '2026-10-31' }];
  const R = A.reconcile(asc, T, acc, 115000, 100000 - 5000 - 3000 - 5000);
  assert.deepStrictEqual([R.lines[0].match, R.lines[1].match, R.extra.map(t => t.id).join(), R.notInApp, R.notOnStmt, R.diff], ['x1', '', 'x2', 20000, -3000, 28000], 'reconcile ' + JSON.stringify(R));
}
// LHDN's own Txt data Example 1, less the fields the app does not track (BIK, accommodation, ESOS, exempt, TP1, CP38, medical)
assert.strictEqual(A.cp8dLine({ name: 'Ali bin Ahmad', taxNo: 'IG03770324020', icNo: '730510-12-5580', taxCategory: 3, empStatus: 2, children: 1 }, { gross: 5000070, epf: 360090, zakat: 170020, pcb: 255525, socso: 11090, eis: 4000 }, '2025-12-15'),
  'Ali bin Ahmad|03770324020|730510125580|3|2|15-12-2025|2|1|2000|50000|||||||3600|1700.20|2555.25|||150', 'CP8D line per the LHDN layout');
assert.strictEqual(A.cp8dLine({ name: 'X' }, { gross: 100 }, '2030-01-01').split('|').length, 22, 'CP8D has 22 fields');
assert.deepStrictEqual([A.retireDate({ icNo: '730510-12-5580' }, 2026), A.retireDate({ icNo: '020101-10-1234' }, 2026), A.retireDate({ icNo: '900101', endDate: '2026-08-31' }, 2026), A.retireDate({}, 2026)], ['2033-05-10', '2062-01-01', '2026-08-31', ''], 'retirement date for CP8D');
assert.deepStrictEqual(['2026-12-20', '2024-02-29', '2027-02-28'].map(A.nextYear), ['2027-12-20', '2025-02-28', '2028-02-28'], 'renewal next year');
{ const ap = A.owedAt({ invoices: [], bills: [{ id: 'b1', billDate: '2026-01-01', total: 200 }], txs: [{ kind: 'expense', billId: 'b1', amount: 50, date: '2026-01-05' }, { kind: 'expense', billId: 'b1', amount: 20, date: '2026-01-06', deletedAt: 'x' }, { kind: 'expense', billId: 'b1', amount: 30, date: '2026-02-01' }, { kind: 'income', billId: 'b1', amount: 99, date: '2026-01-05' }] }, '2026-01-31').ap;
  assert.strictEqual(ap[0].bal, 15000, 'bill owed: only live bill payments up to the date count'); }
assert.deepStrictEqual([A.workValue({ type: 'time', hours: 1.5, rate: 80 }), A.workValue({ type: 'trip', km: 42.5, rate: 0.6 }), A.workValue({ type: 'trip', hours: 3, rate: 1 })], [12000, 2550, 0], 'time and mileage value');
{ const P = (e, s, o) => J(A.payCalc(e * 100, (s == null ? e : s) * 100, o));
  assert.deepStrictEqual(P(3000), { epfEe: 33000, epfEr: 39000, socsoEe: 1475, socsoEr: 5165, eisEe: 590, eisEr: 590 }, 'RM 3,000: EPF band 2,980.01-3,000; SOCSO band 2,900.01-3,000');
  assert.deepStrictEqual(P(3001), { epfEe: 33300, epfEr: 39300, socsoEe: 1525, socsoEr: 5340, eisEe: 610, eisEr: 610 }, 'RM 3,001: next bands');
  assert.deepStrictEqual(P(8000), { epfEe: 88000, epfEr: 96000, socsoEe: 2975, socsoEr: 10415, eisEe: 1190, eisEr: 1190 }, 'RM 8,000: employer 12%, SOCSO/EIS at the RM 6,000 cap');
  assert.deepStrictEqual([P(5000).epfEr, P(5000.5).epfEe, P(5000.5).epfEr, P(25000.5).epfEe, P(25000.5).epfEr], [65000, 56100, 61200, 275100, 300100], 'EPF RM100 bands above RM5k, exact above RM20k');
  assert.deepStrictEqual(P(3000, 3300), Object.assign(P(3000), { socsoEe: 1625, socsoEr: 5690, eisEe: 650, eisEr: 650 }), 'overtime counts for SOCSO and EIS only');
  assert.deepStrictEqual(P(3000, 3000, true), { epfEe: 0, epfEr: 12000, socsoEe: 0, socsoEr: 3690, eisEe: 0, eisEr: 0 }, 'aged 60+'); }
assert.strictEqual(A.pcbMtd({ y1: 300000, k1: 33000, month: 1 }), 0, 'PCB none at RM 3k (rebate)');
assert.strictEqual(A.pcbMtd({ y1: 800000, k1: 88000, month: 1 }), 51420, 'PCB RM 8k in January: RM 6,170 a year / 12, up to 5 sen');
assert.strictEqual(A.pcbMtd({ y1: 800000, k1: 88000, month: 12, ytd: { y: 8800000, k: 968000, x: 11 * 51420 } }), 51380, 'December trues up the year');
assert.strictEqual(A.pcbMtd({ y1: 500000, k1: 55000, month: 1, cat: 2, children: 2 }), 7000, 'spouse not working + 2 children');
assert.strictEqual(A.pcbMtd({ y1: 320000, k1: 35200, month: 6 }), 0, 'low pay: no PCB');
assert.deepStrictEqual([A.pcbMtd({ y1: 800000, k1: 88000, month: 1, zakat: 10000 }), A.pcbMtd({ y1: 800000, k1: 88000, month: 1, zakat: 60000 }), A.pcbMtd({ y1: 800000, k1: 88000, month: 2, ytd: { y: 800000, k: 88000, x: 41420, z: 10000 }, zakat: 10000 })],
  [41420, 0, 41420], 'zakat comes off PCB this month; earlier zakat counts as Z');
const ps = A.partnerSplit(D, '2026-01-01', '2026-03-31', 'mpers'), pq = A.position(D, '2026-03-31', 'mpers');
assert.strictEqual(ps.reduce((s, p) => s + p.closing, 0), pq.equity, 'partner capital adds up to equity');
assert.deepStrictEqual([ps[0].drawings, ps[1].capitalIn], [70000, 200000]);

// tax helper and capital allowances
assert.deepStrictEqual([A.taxIndividual(5000000), A.taxIndividual(10000000), A.taxIndividual(500000), A.taxIndividual(0)], [150000, 940000, 0, 0], 'LHDN table: RM 50k → 1,500, RM 100k → 9,400');
assert.deepStrictEqual([A.taxSme(10000000), A.taxSme(20000000), A.taxSme(-5)], [1500000, 2250000 + 850000, 0]);
const PC = { cost: 10000, purchaseDate: '2026-03-01', caClass: 'general' }, fy = y => A.periodOf('year', y + '-06-01', '12-31');
assert.deepStrictEqual(J(A.caFor(PC, fy(2026), '12-31')), { ia: 200000, aa: 140000, before: 0, residual: 660000 });
assert.deepStrictEqual(J(A.caFor(PC, fy(2031), '12-31')), { ia: 0, aa: 100000, before: 900000, residual: 0 }, 'AA stops when the cost is used up');
assert.strictEqual(A.caFor({ cost: 1500, purchaseDate: '2026-03-01', caClass: 'small' }, fy(2026), '12-31').ia, 150000);
assert.strictEqual(A.caFor(PC, fy(2025), '12-31').ia + A.caFor(PC, fy(2025), '12-31').aa, 0, 'nothing before purchase');
// cash forecast
const FC = A.forecast({ start: 100000, invoices: [{ date: '2026-12-20', bal: 50000 }, { date: '2026-11-01', bal: 1000 }], bills: [{ date: '2026-12-10', bal: 120000 }],
  recurring: [{ name: 'Rent', kind: 'expense', amount: 300, frequency: 'monthly', nextDate: '2026-12-15', anchorDay: 15 }] }, '2026-12-06', 45);
assert.deepStrictEqual([FC.low.bal, FC.low.date, FC.at(45), FC.events.length], [-49000, '2026-12-15', 100000 + 50000 + 1000 - 120000 - 60000, 5], 'forecast finds the low point');
// bank statement import
const BL = A.parseBankCsv('Account,123\nDate,Description,Debit,Credit,Balance\n03/12/2026,"SHOP, A",380.10,,1000\n04/12/2026,DuitNow from Ali,,"1,200.00",2200\n05-Dec-26,FEE,1.00,,2199');
assert.deepStrictEqual(J(BL), [{ date: '2026-12-03', desc: 'SHOP, A', amt: -38010, bal: 100000 }, { date: '2026-12-04', desc: 'DuitNow from Ali', amt: 120000, bal: 220000 }, { date: '2026-12-05', desc: 'FEE', amt: -100, bal: 219900 }]);
assert.strictEqual(A.stmtClosing(BL), 219900, 'closing balance from the CSV');
assert.deepStrictEqual(J(A.parseBankCsv('Tarikh;Butiran;Amaun\n2026-12-01;X;-5.00\n2026-12-02;Y;(7.50)')).map(x => x.amt), [-500, -750]);
const MB = A.matchBank(BL, [{ id: 'e1', kind: 'expense', amount: 380.1, accountId: 'bk', date: '2026-12-01' }, { id: 'e2', kind: 'income', amount: 1200, accountId: 'bk', date: '2026-12-20' }], 'bk');
assert.deepStrictEqual(J(MB.map(x => x.match)), ['e1', '', ''], 'match by amount within 3 days only');

// 2. Code.gs pure parts, with tiny stand-ins for Apps Script services
const gs = fs.readFileSync(path.join(root, 'apps-script', 'Code.gs'), 'utf8');
const ctx = { Utilities: { formatDate: () => '2026-12-06' } };
vm.runInNewContext(gs, ctx);
assert.strictEqual(vm.runInContext('testCore()', ctx), 'All core tests passed');
// long sign-in keys: made from a Google sign-in, found by hash, refused once expired, cannot make more keys, gone on logout
{ const P = {}, crypto = require('crypto');
  Object.assign(ctx, { PropertiesService: { getScriptProperties: () => ({ getProperty: k => P[k] ?? null, setProperty: (k, v) => { P[k] = v; }, deleteProperty: k => { delete P[k]; }, getProperties: () => Object.assign({}, P) }) } });
  Object.assign(ctx.Utilities, { DigestAlgorithm: { SHA_256: 'sha256' }, computeDigest: (a, v) => [...crypto.createHash(a).update(v).digest()], base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'), getUuid: () => crypto.randomUUID() });
  const r = vm.runInContext('newSession({ token: "google", device: "iPhone" }, { email: "a@x.com" })', ctx);
  assert.ok(/^s1\.[0-9a-f]{64}$/.test(r.session) && r.days === 180);
  assert.ok(!JSON.stringify(P).includes(r.session.slice(3)), 'only the hash is stored');
  ctx.T = r.session; assert.strictEqual(vm.runInContext('sessionEmail(T)', ctx), 'a@x.com');
  assert.throws(() => vm.runInContext('newSession({ token: T }, { email: "a@x.com" })', ctx), /Sign in with Google/);
  const k = Object.keys(P)[0]; P[k] = JSON.stringify(Object.assign(JSON.parse(P[k]), { exp: Date.now() + 864e5 }));
  vm.runInContext('sessionEmail(T)', ctx); assert.ok(JSON.parse(P[k]).exp > Date.now() + 179 * 864e5, 'each use pushes the expiry out');
  P[k] = JSON.stringify(Object.assign(JSON.parse(P[k]), { exp: Date.now() - 1 }));
  assert.throws(() => vm.runInContext('sessionEmail(T)', ctx), e => e.code === 'auth'); assert.ok(!P[k], 'expired key removed');
  const r2 = vm.runInContext('newSession({ token: "google" }, { email: "b@x.com" })', ctx); ctx.T = r2.session; vm.runInContext('endSession({ token: T })', ctx);
  assert.throws(() => vm.runInContext('sessionEmail(T)', ctx), /sign in again/i, 'logout ends the key');
  vm.runInContext('newSession({ token: "google" }, { email: "c@x.com" })', ctx); vm.runInContext('signOutEveryone()', ctx); assert.deepStrictEqual(Object.keys(P), []);
}
console.log('All tests passed');
