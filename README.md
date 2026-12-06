# Business Tracker

A shared finance tracker for the business. It works on iPhone, iPad, Android and PC. It is one `index.html` PWA on GitHub Pages. Data lives in a Google Sheet, and receipts are saved in Google Drive.

## Status: phases 1, 2 and 3 built

| Built | Not yet |
|---|---|
| **Phase 1:** offline PWA, Google sign-in with the Members check, accounts, categories, expenses with receipt photos filed in Drive, sync pill | |
| **Phase 2:** customers, items, invoices with lines, discounts, part payments, quotations turned into invoices, invoice/quotation PDFs filed in Drive `Invoices/YYYY-MM/`, send by WhatsApp, business profile (owner edits) | |
| **Phase 3:** suppliers, bills (count on bill date, pay in parts, bill copy filed in Drive `Bills/YYYY-MM/`), recurring entries posted by the server every morning (6am), yearly budget split into months per category plus an overall cap, a reason is asked when a save goes over budget | Approvals, activity log screen (phase 4) · Reports (phase 5) · reminders, OCR (6) · close, tax (7) · Ledger link (8) |

Invoice numbers are given by the server at sync, so two phones never make the same number. Totals, amount paid and status are also worked out on the server from the lines and payments. Revenue counts when an invoice is issued (accrual basis); a payment against it only moves cash.

### Updating the server after a new phase

1. Copy the new `apps-script/Code.gs` from GitHub and paste it over the old one in Apps Script. Save.
2. Run `setup()` once. It adds the new columns and settings and leaves your data alone.
3. Run `testCore()`. It should finish with no error.
4. Deploy → Manage deployments → ✏️ → Version: **New version** → Deploy. The link stays the same.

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
