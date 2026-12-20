# Business Tracker

A shared finance tracker for the business. It works on iPhone, iPad, Android and PC. It is one `index.html` PWA on GitHub Pages. Data lives in a Google Sheet, and receipts are saved in Google Drive.

## Status: all 8 phases built

| Built | Not yet |
|---|---|
| **Phase 1:** offline PWA, Google sign-in with the Members check, accounts, categories, expenses with receipt photos filed in Drive, sync pill | |
| **Phase 2:** customers, items, invoices with lines, discounts, part payments, quotations turned into invoices, invoice/quotation PDFs filed in Drive `Invoices/YYYY-MM/`, send by WhatsApp, business profile (owner edits) | |
| **Phase 3:** suppliers, bills (count on bill date, pay in parts, bill copy filed in Drive `Bills/YYYY-MM/`), recurring entries posted by the server every morning (6am), yearly budget split into months per category plus an overall cap, a reason is asked when a save goes over budget | |
| **Phase 4:** approvals (Settings → Business profile → Approvals; default: a partner's over-budget spend waits for the owner's OK), "Needs you" screen (approve / ask / reject, overdue invoices, bills due, budget alerts), activity log with filters, restore deleted entries for 30 days, then a daily purge | |
| **Phase 5:** Reports tab: statements pack in **MPERS or MFRS** (financial position, profit or loss, changes in equity, cash flows, notes), month / quarter / financial year with comparatives, Save as PDF and CSV; monthly P&L, budget vs actual, who owes (aging), sales by customer and item; fixed assets with depreciation; leases (MFRS 16); partner capital accounts; doubtful invoices | |
| **Phase 6:** WhatsApp payment reminders (friendly / firm / final, templates in Settings), morning email digest (8am, off by default), receipt reading fills amount, date, shop and category | |
| **Phase 7:** month-end close (Settings → Month-end close): checklist, statement balances, **lock** a month (the server refuses any add, edit or delete dated in it, from every phone, offline edits too; owner unlocks, logged); sales goal per month; tax set-aside (rate in Business profile, no default) with "Move to tax reserve"; tax helper: Form B / P / C estimate and capital allowance schedule | |
| **Charts:** Home (6 months revenue / expenses / net, where money went), Expenses (by category, tap to filter; 6-month spend vs budget), Budget (year spent vs budget), Sales (invoiced vs collected), Reports (monthly P&L, budget vs actual, who owes by age, top customers and items, 90-day cash line). Tap a bar to see numbers, tap again to open that month; mouse hover and keyboard work too | |
| **Phase 8:** Ledger link (owner capital and drawings go to your personal Ledger), Dashboard summary endpoint, bank statement CSV import and matching, 30 / 60 / 90-day cash forecast, customer statement of account (PDF, WhatsApp), backup download | |, activity log screen (phase 4) · Reports (phase 5) · reminders, OCR (6) · close, tax (7) · Ledger link (8) |

Invoice numbers are given by the server at sync, so two phones never make the same number. Totals, amount paid and status are also worked out on the server from the lines and payments. Revenue counts when an invoice is issued (accrual basis); a payment against it only moves cash.

### Updating the server after a new phase

1. Copy the new `apps-script/Code.gs` from GitHub and paste it over the old one in Apps Script. Save.
2. Run `setup()` once. It adds the new columns and settings and leaves your data alone.
3. Run `testCore()`. It should finish with no error.
4. Deploy → Manage deployments → ✏️ → Version: **New version** → Deploy. The link stays the same.

Extra for phases 4–6:
- **Receipt reading:** in Apps Script, Services (left side) → **+** → **Drive API** → Add. Without it the app still works; it just does not fill in receipts.
- **Partnership:** in the `Members` tab, type each person's profit share in the new `share` column (e.g. 50 and 50). The reports split profit and capital by it.
- `setup()` asks for two new permissions (Google Docs for receipt reading, email for the digest) and adds the daily 3am purge and 8am digest triggers.

Extra for phases 7–8 (all optional):
- **Ledger link:** Script Properties → add `LEDGER_URL` (Ledger's `/exec` link), `LEDGER_KEY` (the `KEY` at the top of Ledger's script; it must not be `''`), `LEDGER_ACCOUNT` (the name of the Ledger account your drawings go into, e.g. `Maybank`) and, if you like, `LEDGER_CATEGORY` (a Ledger category name). Only the owner's own capital in and drawings are sent, with fixed ids `biz-<id>`; edits update them and deletes remove them. It runs at each sync and again at 7am. Settings → Ledger link shows the last result.
- **Queue link:** finished orders from the Queue booking app come in as paid invoices. In this script's Script Properties add `QUEUE_URL` (Queue's `/exec` link) and `QUEUE_KEY` (the same text as `EXPORT_KEY` in Queue's Script Properties). Then, as the owner, open Settings → Queue link and pick the account the money goes into. Run `installTriggers()` once more for the 5am check. Orders from the last 90 days are checked at each sync (at most every 10 minutes) and at 5am. Each order becomes invoice `queue-<order id>` with its own number and a payment, and is added only once. A customer is matched by phone digits, otherwise a new one is made. Orders in a locked month wait until the month is unlocked. Settings → Queue link shows the last result.
- **Dashboard tile:** Script Properties → `SUMMARY_KEY` (any long random text). Then `GET <exec URL>?action=summary&key=<SUMMARY_KEY>` returns `{ cash, toCollect, overdueCount, overdueAmount, pendingApprovals, salesGoalPct, lastSync }`. The Dashboard repo is not in this project, so its tile is not built here.

### Logo

Settings → Business profile → **Add logo** (owner only, needs internet). Use a PNG or JPG; a PNG with a see-through background looks best. The logo is saved in your `Business` Drive folder and printed at the top of new invoices, quotations and statements. PDFs made before keep their old look: open the invoice and make the PDF again. A fully paid invoice also shows a **PAID** stamp, so it can be sent as the receipt. Needs server version `2026-12-13.1`.

### Staying signed in

A Google sign-in lasts only 1 hour, so after you sign in with Google once, the server gives that phone its own sign-in key. The key lasts **180 days from the last time the app is used**, so a phone used every few months never asks again. Only a scrambled copy (SHA-256) is kept, in Script Properties, not in the Sheet.

- Taking someone off the `Members` tab still blocks them at once.
- **Sign out** in Settings ends that phone's key.
- **Lost a phone?** In Apps Script, run `signOutEveryone()`. Every device then has to sign in with Google again.
- Each business has its own key, so opening a business for the first time on a phone asks for a Google sign-in once.
- This needs server version `2026-12-12.1` or later. Until the server is updated, the app keeps working as before (sign in about every hour).

### Another business

Each business has its own Google Sheet, Drive folder, members and reports, so nothing mixes.

1. Make a new empty Google Sheet and a new Drive folder for it. In the Sheet: Extensions → Apps Script → paste `Code.gs` (as in Setup).
2. In that Apps Script, set the Script Properties again: `SHEET_ID` (the new Sheet), `ROOT_FOLDER_ID` (a new Drive folder), and `OAUTH_CLIENT_ID` (the same client ID as before). Run `setup()`, then Deploy → New deployment → Web app (Execute as **Me**, access **Anyone**).
3. Add your partner to the new `Members` tab if they work in this business too.
4. In the app: Settings → Businesses → Switch or add → **+ Add a business**. Paste the new `/exec` link. Only `https://script.google.com/macros/s/…/exec` links are accepted.

When there is more than one business, a button by the title shows which one is open; tap it to switch. Each business keeps its own copy on the device, and its unsynced changes wait until you open it again. The Ledger link and the summary key are set per business in that business's Script Properties.

**Nature of business** (Business profile) needs the server update for this version (`2026-12-11.1`): paste the new `Code.gs`, Deploy → New version. Until then that field does not save.

### Sales documents, time, stock and payroll (server `2026-12-14.1`)

Paste the new `Code.gs`, run `setup()` once (it adds the new columns and the `WorkLogs`, `StockMoves`, `Employees` and `Payslips` tabs), then Deploy → New version.

- **Delete an invoice:** open it → **Delete** (bottom row). Drafts and quotations: anyone who may delete them. Issued invoices: owner only; its payments go with it, and its number is skipped. Delete its credit or debit notes first. To keep an issued invoice on record at RM 0, use **Void** instead (only when it has no payments). Restore from the Activity log within 30 days.
- **DuitNow QR:** Business profile → **Add DuitNow QR** (a screenshot of your bank's QR). It prints on unpaid invoices and debit notes.
- **Credit note** (open an invoice → Credit note): lines are copied from the invoice; lower them to what you take back. Then **Use on an invoice** (no money moves) or **Refund** (money out). An unused credit note lowers what the customer owes. Numbers `CN-0001`.
- **Debit note** (open an invoice → Debit note): an extra charge, owed like an invoice. Numbers `DN-0001`.
- **Payment receipt:** tap **Receipt** by a payment on an invoice. Official receipt PDF, numbers `RCP-0001`, filed in Drive `Issued receipts/YYYY-MM/`.
- **Delivery order:** open an invoice → Delivery order. Lines and quantities only, with signature lines, filed in Drive `Delivery orders/`.
- **Deposits / progress billing:** open a quotation → **Bill a deposit** (type 30% or RM 300), **Bill another part**, **Bill the rest**. The quotation shows what is left to bill.
- **Category learning:** typing a shop or picking a supplier you used before fills its last category ("Same as last time").
- **Projects / tags:** a Project box on invoices, bills and expenses. Reports → Projects shows income, costs and profit per project.
- **Time & trips** (Sales → Time & trips): log hours or kilometres. Hourly and mileage rates are set in Business profile (mileage defaults to RM 0.60/km). Tap a customer under "Not billed yet" to make a draft invoice from their hours; **Claim as expense** turns trips into one mileage expense.
- **Stock** (Sales → Stock): open an item, tick **Count stock**, type opening qty, cost and the warn-at level. **Stock in** records purchases; **Adjust** for broken or lost (minus). Issued invoices and debit notes take stock out, credit notes put it back. Low stock shows in "Needs you". Value is at average cost. The statements are not changed: stock you buy is still an expense when you pay for it.
- **Payroll** (Expenses → Payroll): add staff (with tax category, children, aged 60+), then **Make payslips** each month. Amounts follow the statutory rules:
  - **EPF** (Third Schedule): basic + allowances, not overtime. RM20 wage bands to RM5,000, RM100 bands to RM20,000, exact above, rounded up to the ringgit. 11% employee; employer 13% (12% above RM5,000). Aged 60+: 0% / 4%.
  - **SOCSO** (First Category 0.5% / 1.75%; aged 60+ Second Category, employer 1.25% only) and **EIS** (0.2% / 0.2%, none from 60): wages include overtime, RM100 bands, capped at RM6,000.
  - **PCB / MTD**: LHDN's computerised formula with this year's earlier payslips (year to date), tax category, children, EPF relief to RM4,000; rounded up to 5 sen, nothing under RM10. **Zakat** cut from salary (set a monthly amount on the staff form, editable per payslip) is a deduction line and lowers that month's PCB by the same amount; earlier months' zakat counts in the formula. The "Pay by the 15th" card adds it as "Zakat (state zakat body)". Not covered: other TP1 reliefs, bonus formula, pay from a previous employer this year, foreign workers, wages under RM200 — type those amounts by hand.
  - **PDF / send** makes the payslip PDF (employer and staff details, pay period, earnings with overtime hours, each deduction, net pay, employer contributions, year-to-date), files it in Drive `Payslips/YYYY-MM/` and opens WhatsApp to the staff member's phone. **Print** works offline as a backup. **Pay** saves the net pay as an expense; **Record this payment** saves what you pay KWSP, PERKESO and LHDN as one expense.
  - Needs server `2026-12-15.1`: paste `Code.gs`, run `setup()` (new columns), Deploy → New version.

### Receipt photos: crop, turn, save

After you take or upload a receipt photo (expense or bill), tap **✂️ Crop** and drag the corners (or the box) to cut away the table and background, then **Use this crop**. **↻ Turn** rotates it a quarter turn. **⬇ Save to phone** opens the share sheet on iPhone/Android (choose Save Image) or downloads it on a computer. Only the cropped photo is uploaded to Drive. A receipt already saved has **Download ⬇** next to "View saved receipt". Works offline; no server update needed.

### Categories and report groups (MFRS / MPERS)

Each category belongs to a report group, which is its line in the statement of profit or loss (expenses by function, MFRS 101 / MPERS Section 5): **Cost of sales, Selling & distribution, Administrative, Other operating expenses, Other expenses, Finance costs, Tax & zakat**; income is **Revenue**, **Other income** or **Finance income (interest)**. Interest earned is shown as Finance income next to Finance costs, with a **Net finance costs** line (interest paid less interest earned). Settings → Categories → **+ Standard** adds the usual Malaysian categories under each group and moves the older default ones (that were in "Operating") into the right group; your own categories are left alone. Depreciation is shown in Administrative expenses, and a second table, "Analysis of expenses by nature", lists the same costs per category (MFRS 101.104 / MPERS 5.11). Ask your accountant if a category should sit in a different group.

### SST, other currencies, marketplaces, bills by email, bank rules, petty cash (server `2026-12-16.1`)

- **SST**: put your SST no. (and usual rate, e.g. 8) in Business profile. Each invoice and quotation line then has an SST rate (No SST, 5, 6, 8, 10%); items can carry their own rate. A discount lowers the SST in proportion. The PDF shows SST per line and an SST total. SST is not revenue: it is shown as **SST payable** on the balance sheet. Pay Customs as an expense in an **SST payment** category (group "SST paid to Customs", added by + Standard); that clears the payable and is not a cost. Reports → **SST** shows each 2-month period (Jan–Feb, Mar–Apr…): taxable value and SST by rate, invoices with SST, what was paid, and the SST-02 due date. On bills, "SST included" is noted for information; it stays part of the cost.
- **Other currencies**: invoices, quotations and bills can be in USD, SGD, EUR and more. Type the rate (1 USD = RM …) from your bank or BNM; the books keep the RM value at that rate. When paid, enter the foreign amount and the RM that actually reached (or left) the bank: any difference is booked as **Foreign exchange gain** (other income) or **loss** (other expenses). Credit and debit notes use their invoice's currency. Deposit / part billing works on RM quotations without SST only.
- **Marketplace** (Sales → Marketplace): download the payout / income / settlement report from Shopee, TikTok Shop or Lazada Seller Centre, save as CSV, and choose it. Each payout day becomes one sale (before fees) and one "Marketplace & payment fees" expense, into the account you pick (a Cash account called e.g. "Shopee wallet" works well; move money to the bank with a Transfer). Importing the same days again replaces them. Check the totals against Seller Centre: column names change between report types.
- **Bills by email**: in Apps Script run **installBillMail** once (allow Gmail). Then forward a supplier's bill (PDF or photo) to your **+bills** address (e.g. `you+bills@gmail.com`, shown in Expenses → Bills). Every 15 minutes it becomes a bill **waiting for your OK**, the file saved in Drive › Bills, the supplier found by email or name (or added), and the amount read from the file when Drive can read it. Open it, check, save. It only reads unread mail sent to the +bills address.
- **Bank rules** (Bank statement page): one per line, `grab = Transport`. Adding a bank line, or typing a shop on an expense, picks that category.
- **Petty cash** (Expenses → Petty cash): a Cash account you **Top up** from the bank, **Spend** from, and **Count**; a count that does not match is booked as Cash shortage or Cash overage.
- **Statement of account**: open a customer → Statement (PDF + WhatsApp), by month.

After updating Code.gs run **setup()** (adds the new columns), then Deploy → New version.

### Staff, orders, loans, renewals, zakat (server `2026-12-17.3`)
- **Staff claims** (Expenses → Payroll): staff paid from their own pocket, with a receipt photo. Paid back when you pay their salary; each claim becomes its own expense in its own category.
- **Leave** (Payroll): annual, sick, hospital, unpaid. Balance per person against the Employment Act 1955 minimums (annual 8 / 12 / 16 days by years of service, first year by months; sick 14 / 18 / 22; hospital 60).
- **Year end** (Payroll): Borang EA per staff member, laid out like LHDN's C.P.8A (Pin. 2023) sections A to F on one A4 page, to sign and give by 28 Feb. Set the employer no. (E), LHDN branch and signing officer in the business profile; salary + overtime go in B1(a), allowances in B1(c), SOCSO includes EIS as LHDN's notes ask. Also and the CP8D file `P<E no.>_<year>.txt` in LHDN's e-Data Praisi layout (C.P.8D Information Layout, Pin. 2023), ready to upload in MyTax by 31 Mar. Set the employer no. (E) in the business profile, and each staff member's employment type; the retirement date defaults to age 60 from the IC. Benefits in kind, accommodation, ESOS, exempt allowances, TP1 claims, CP38 and medical insurance are left blank: the app does not track them.
- **Purchase orders** (Expenses → Orders): order, print / PDF, then *Received* makes the bill and adds counted items to stock at the order's cost.
- **Loans & hire purchase** (Expenses → Loans): set the schedule on a Loan account. HP uses the flat rate with the Rule of 78; bank loans use reducing balance. *Pay instalment* saves the interest as an expense and the principal as a transfer that lowers the loan.
- **Renewals** (Expenses → Renewals): SSM, licences, insurance, road tax. In Alerts and the morning email from N days before (default 30). *Renewed* moves it a year on.
- **Deposits and retention**: a quotation's first part bill is a *Deposit invoice*. On a later invoice, *Take off a deposit* adds a minus line. Retention (amount + date) is money the customer may keep: the invoice is not overdue while only that is left before its date.
- **Credit limit** per customer: asks before issuing an invoice that takes them over.
- **Profit by product** (Reports → Sales): sales less cost (average stock cost, or the item's cost each).
- **Price calculator** (Items → edit): the price that leaves your margin after platform % and fixed fees.
- **Business zakat** (Reports → Zakat): working-capital method (cash + customers owe + stock − suppliers − SST − cards), 2.5% (Hijri) or 2.577% (calendar year), set your state's nisab. Loans are left out. *Record zakat paid* makes the expense.
- After updating: paste the new Code.gs, run `setup()` once (adds the new sheets and columns), then Deploy → New version.

### Bank reconciliation (server `2026-12-18.1`)
- Bank page → *Match a bank statement*: choose the account and the bank's CSV. Each line is matched to an entry with the same amount within 3 days; *Add* the ones missing.
- *Reconcile to <last date>* shows the app's balance on that day, the statement's closing balance (read from a Balance column, or type it) and the difference, split into lines missing from the app, entries not on the statement yet, and anything from before the statement.
- *Mark matched as cleared* stamps those entries with the statement date (new `clearedAt` column on Transactions; shown as ✓ Bank). Cleared entries are not matched again by a later statement, and marking cleared works in a locked month. A copy of the CSV goes to Drive › Statements › month.
- After updating: paste the new Code.gs, run `setup()` once (adds the `clearedAt` column), then Deploy → New version.

### Sync safety fixes (server `2026-12-20.1`)
- A file the server refuses (e.g. a PDF over 10 MB) is dropped with a message instead of stopping every later sync; the app refuses PDFs over 10 MB up front.
- A phone sends at most 400 changes per request and sends the rest straight after (the server takes 500), so nothing is skipped after a long offline spell.
- Locked months: the app now stops payslips, staff claims, stock moves and work logs in a locked month, as the server does.
- Invoice PDFs, receipt numbers and the daily Ledger retry take the server lock and change only their own cells, so they cannot write back an old copy of a row or hand out the same receipt number twice.
- After updating: paste the new Code.gs, then Deploy → New version (no `setup()` needed).

### How the reports count

- Only approved, not deleted entries count. Waiting or rejected ones are left out.
- Opening balances of accounts, and fixed assets bought before using the app, count as capital put in.
- Buying or selling a fixed asset from an account also adds a cash entry, so the bank balance and the cash flow see it.
- The balance sheet shows an "Unreconciled difference" line if assets ≠ liabilities + equity. The tests check it is 0.
- Leases: keep recording the rent as normal expenses in the lease's category. The MFRS version swaps those payments for depreciation and interest.

## Does it connect to Ledger (Finance-Tracker)?

**Not yet. It is planned for phase 8, and it is doable.** I read `Finance-Tracker/apps-script/ledger-sync.gs`:

- Ledger has **no "add transaction" action**. Its script takes `sync` with the whole ledger (`tx`, `accs`, …) and a secret `KEY`, then merges by `id` (newer `u` wins), with a `del` map for deletes.
- That merge also takes a *partial* upload. So the Business script can send only `{ cfg:{u:0}, tx:[…] }` for owner capital and owner draws, with fixed ids like `biz-<id>`. Edits re-send the same id, and deletes go in `del`. Nothing in Ledger needs to change.
- Plan: put Ledger's `/exec` URL and `KEY` in this script's Script Properties (`LEDGER_URL`, `LEDGER_KEY`), never in `index.html`. Save the Ledger id in `ledgerRef`.
- Another option, like Ledger's `GARAGE_ID`: Ledger reads this Sheet read-only. That one needs a change in Ledger.

## Setup (do once, by hand)

1. **Sheet and folder.** Make a Google Sheet called `[Business] Tracker` and a Drive folder called `Business`. Share both with your wife's Google account (Editor).
2. **Apps Script.** In the Sheet: Extensions → Apps Script. Paste `apps-script/Code.gs`.
   - Project Settings → Script Properties:
     - `SHEET_ID`: from the Sheet URL, between `/d/` and `/edit`
     - `ROOT_FOLDER_ID`: from the folder URL
     - `OAUTH_CLIENT_ID`: from step 3
   - Run `setup()` once and allow access. It makes all the tabs, the default categories, the settings, the Drive sub-folders, and a `Members` row for you as owner.
   - Run `testCore()` and check that it says "All core tests passed".
3. **OAuth client.** In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type *Web application*. Set *Authorised JavaScript origins* to `https://syahman312.github.io`. Copy the client ID.
4. **Deploy.** Deploy → New deployment → Web app. Set *Execute as*: **Me**. Set *Who has access*: **Anyone**. The app calls it with `fetch` from another site, which carries no Google cookies, so "Anyone with a Google account" would block every call. The sign-in token and the `Members` tab are the real gate. Copy the `/exec` URL.
5. **Config.** In `index.html`, fill in `CONFIG.API_URL` (the `/exec` URL) and `CONFIG.CLIENT_ID`. Both are safe to make public: the `Members` check is the real gate.
6. **Members.** Add your wife to the `Members` tab: `email`, `name`, `partner`, `TRUE`. Change the name `Owner` on your own row to your name.
7. **GitHub Pages.** Repo Settings → Pages → deploy from branch `main`, folder `/`.
8. **Install** on each device:
   - iPhone and iPad: Safari → Share → Add to Home Screen
   - Android: Chrome → Install app
   - PC: Edge or Chrome → Install

After you change `Code.gs`, use Deploy → Manage deployments → edit → *New version*. That keeps the same URL.

## How sync works

- Each device keeps a full copy in IndexedDB. The app reads from that copy, so it opens at once, even offline.
- Each save goes into an outbox. The outbox is sent when the device is online: on open, when the app comes back into focus, after each save, and every 2 minutes. If sending fails, the app waits longer each time before it tries again.
- Photos go first. Each one is shrunk on the phone (longest side 1600 px, JPEG quality 0.8). The Drive file is named `2026-12-04_Shop_380.00.jpg`. If you change the shop, date or amount, the file is renamed and moved to the right month folder.
- The newest change to a row wins, by `updatedAt`. An older edit is not applied, but it is kept in the `Log` tab.
- The server stamps every row with `syncedAt`, and devices pull by that time. A phone with a wrong clock still gets every change. This `syncedAt` column is an extra one, not in the spec.

## Tests

```bash
node tests/test.js
```

This checks the money maths (net profit = revenue − expenses; deleted and pending entries are not counted; transfers and owner money are not profit) and the server's sync rules.
