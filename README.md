# Estimate Builder + Construction CRM

A standalone web app for Drywall, Stucco and Painting contractors: build commercial
estimates from a service list and track every client through a CRM pipeline.
Plain HTML, CSS and JavaScript, with no frameworks and no build step.

**Open the CRM:** https://evercraftinfoadmin-sketch.github.io/Estimation-App/ (published from `main`;
see [docs/PRODUCTION_HOSTING.md](docs/PRODUCTION_HOSTING.md)).

## Features

**Estimate Builder**: client details plus the three main categories (Drywall, Stucco, Painting).
**+ Add Category** adds your own categories (Roofing, Flooring, Tile, …) as extra sections;
they are saved, can hold services, and are managed on the Services page.
Each category holds unlimited line items: *Service, Quantity, Price, Total*.
There are no units: line total = quantity × price.
Totals: category totals, subtotal, markup, sales tax and grand total.
Save, Print / PDF, Email Client, Reset.

**Saved Estimates**: search (client, address, estimate #), status filter
(draft, sent, accepted, rejected, completed), and Open / Edit, Duplicate, Print, Email,
Create / Open CRM Project and Delete. Estimate numbers (EST-2026-1001, 1002, …) are never duplicated.

**Change Orders**: extra work or work removed after the client agreed to an estimate. Use
**+ Change Order** on an accepted estimate (Saved Estimates, the Estimate Builder header), on the
CRM project window, or on a Client / Job or Start the Project card. The builder opens a change
order for the same client, address, project and tax rate, numbered after the original
(EST-2026-1042-CO1, -CO2, …). Add the extra work under the normal categories and the work taken out
under **Credit (work removed)**: those lines are subtracted, so a change order can be negative. The
side panel shows the original contract, previously approved change orders and the new contract
total, and so do the PDF and the email. Send, email or send it for signature like an estimate; a
signed change order is Accepted automatically. Accepted change orders are added to the CRM project's
total (the card shows "🔁 N change orders").

**One invoice per job, change orders included**: change orders are never billed on a separate
invoice. Each approved change order is added to the job's invoice automatically as its own group of
lines (number, approval date, description, cost), also when the invoice was made and sent earlier.
If an approved change order is edited, its lines on the invoice are replaced; if it is un-approved
(rejected / back to draft) or deleted, they are removed. The invoice, its PDF and its email show
**Original estimate**, each change order, **Approved change orders**, **Updated total**,
**Payments received** and **Remaining balance**, so the client receives one consolidated invoice.
The change orders stay separate records (create, edit, approve, sign and track them as before); the
project window shows which invoice bills each one. Older invoices whose change order lines were
copied by name are linked to them when opened, never duplicated.
The CRM project stays linked to the original estimate. Duplicate on a change order makes the next
change order of the same job.

**📅 Month of a project**: every CRM card has a **📅 Month** menu (also in the project window,
under Pipeline). Choose the month the project counts in (November 2026, December 2026, …); the
board's **All months** filter shows one month's projects. On **💰 Financials → By month** a project
with a month counts its revenue, costs and profit in that month, whatever its stage; a completed
project without a month counts in the month it was completed. Under the table, **Projects by
month** lists each month's projects with their total.

**Invoices**: one invoice per signed estimate (contract). On the Estimate page, **🧾 Make Invoice**
makes an invoice from that estimate once the client signed it (or it is marked Accepted); after
that the button is **View Invoice**. The same button is on Saved Estimates, the CRM project window
and the job card. The invoice is a separate record: it copies the client, property address, lines,
tax and accepted change orders, keeps a link to its estimate, CRM project, client and property, and
editing it never changes the estimate. A client with several signed estimates gets a separate
invoice for each, with its own payments. A second invoice from the same estimate is refused (the
existing one opens). In the invoice: edit lines and prices, scope of work, payment terms, amount due
now (e.g. a deposit), message to the client and internal notes (never sent). **Payment status**:
*Unpaid* (amount paid $0), *Partially Paid* (enter the amount received; the remaining balance is
worked out) or *Paid in Full* (balance $0); every payment is listed with its date and method. Print,
download the PDF or email it; reopen it any time. The client window lists all the client's invoices
(invoice #, estimate, property, total, payment status, balance).
**+ New Invoice** (an invoice not made from an estimate) has an **Existing client** search: type part of
a name, phone or email and pick the client from the CRM. Their name, email, phone and address (the
client's property; choose one when they have several) are filled in and the invoice is linked to that
client, so no duplicate client is made. The fields stay editable; changes stay on the invoice. Press
**New client** (or leave the search empty) to type a new client by hand; if the email or phone typed
belongs to an existing client, the window offers to use that client.

**Services**: the service database with search, category filter, add, edit, delete and
enable / disable. The Estimate Builder loads a service's name and default price; changing the
price in an estimate never changes the default. Custom services can be used once or saved to the list.

**CRM**: a Kanban pipeline:
Leads / Clients → Prospects → Client / Job → Start the Project → Project Completed → Follow-up.
It covers prospect quote status, job scheduling and technician, the start-project and completion
checklists (X / Y completed), follow-ups, and **photos** for each project (job photos, before / after,
reports; with captions). A project can create an estimate pre-filled with the
client, and a saved estimate can create (or open) its single CRM project. The estimate stays the
source of truth for pricing.

**Several projects per customer** (tab **📁 Projects** in the lead window): one customer, any number
of separate jobs, each with its own name, description, property address, status, estimates, financials
and history. **+ Add New Project** adds a job for the same customer (no duplicate lead or customer);
**+ Create Estimate** in each project adds an estimate to that project; a project can hold several
estimates, one of them the *main* estimate (contract value, invoice, financials). Leads made earlier as
duplicates of the same customer can be added to the customer's projects (nothing is deleted).
See [docs/MULTIPLE_PROJECTS.md](docs/MULTIPLE_PROJECTS.md).

**Financial Dashboard** (tab **💰 Financial Dashboard** in every CRM project window): the money of
one job in one place. See [docs/FINANCIAL_DASHBOARD.md](docs/FINANCIAL_DASHBOARD.md).
- 13 figures at the top: total revenue, original contract, approved additional work, materials, labor,
  basic expenses, unexpected expenses, rework, total costs, net profit, profit margin, outstanding client
  payments and unpaid payroll.
- Sections where records are added, edited and deleted without leaving the window (saved right away):
  **Materials** (supplier, qty, unit, unit price, purchase date, paid / not paid), **Labor & Payroll**
  (hours × rate or fixed pay, payment history, Paid / Partially Paid / Unpaid), **Basic Expenses**
  (transportation, fuel, equipment rental, parking, delivery, disposal, permits, other), **Unexpected
  Expenses**, **Rework** and **Additional Work** (Proposed / Approved / Completed / Paid).
- Revenue = original contract + approved additional work; costs = materials + labor + basic + unexpected +
  rework; net profit and margin follow. Proposed work never counts until it is approved.
- Nothing is typed twice: the contract comes from the linked estimate, accepted change orders are
  approved additional work automatically, and invoices / client payments come from the project's invoices.
- Cash flow (invoiced, collected, receivables, paid expenses) is kept apart from profitability (revenue,
  accrued expenses, unpaid payroll, net profit). **Estimate vs actual** compares a planned budget with the
  actual costs and highlights overruns and savings; an expense breakdown shows each category's share.
- Filters (date, category, employee / supplier, payment status), a transaction history, and receipt /
  invoice / photo / document attachments (kept in this browser, like project photos).
- The CRM card shows the job's profit ("💰 Profit $X · Y%").
- **💵 Client Payments** on the dashboard: record money received from the client, on one of the job's
  invoices (the invoice updates too) or as a deposit before the invoice exists.
- The **💰 Financials** menu page lists every project's revenue, costs, profit, margin, client balance and
  unpaid payroll with company totals, filters and CSV export; a row opens that project's dashboard.
  Profit counts only completed projects; jobs in progress are shown apart.

**Settings**: company details (phone, email, license #), default markup, sales tax, what the tax applies to,
the next estimate #, and the **Terms & Conditions** that are added to every estimate PDF and email.

**Address verification (Google Places)**: the client address fields in the Estimate Builder and
the CRM project / new-lead window suggest real addresses as you type. Selecting a suggestion saves
the standardized address, its parts (number, street, unit, city, state, ZIP, country), coordinates
and Google place id, and marks it **Verified**. Typing in a verified address removes the verification
until a suggestion is chosen again. Results without a street number can be confirmed as
**Needs review**, and "Keep Entered Address" keeps your own text (also *Needs review*).
Units (Apt 4B, Suite 200, #12) are kept, and nothing is invented. "Open in Google Maps" appears when
coordinates exist. Address filters on Saved Estimates and CRM (Missing / Unverified / Needs review /
Incomplete / Verified) find records to fix one by one; old records are never changed automatically.
Linked estimates and CRM projects share the address saved last, but a verified address is never
replaced by an unverified one. Setup: [docs/GOOGLE_MAPS_SETUP.md](docs/GOOGLE_MAPS_SETUP.md)
(no key = addresses are simply typed and stay *Unverified*).

**Import & Backup**: ⬆ Import (CRM, Saved Estimates, Settings) reads leads and estimates from a
previous system as **Excel (.xlsx) or CSV**: columns are matched automatically and can be changed,
rows with the same Estimate # become one estimate, and existing estimate numbers / CRM clients are
not duplicated. Imported estimates keep their totals (0% markup and tax). Settings → Download Backup
saves all data (except photos) as a JSON file; Restore Backup loads it again.
Excel files are read with SheetJS, loaded from cdnjs only when an .xlsx file is chosen.

**Shared cloud data (Base44)**: when `js/config.js` has a Base44 app id, employees sign in
with the ☁ button. Estimates, CRM projects, services, categories and company settings are then
shared, with access enforced by Base44 (owner / admin / member). Changes sync near real time
(realtime events + a check every minute), and conflicts never overwrite anyone's work. Setup and rules:
[docs/BASE44_SETUP.md](docs/BASE44_SETUP.md). On `main` the app uses the **production** Base44 app
"EverCraft CRM"; feature branches use the test app (fake data).

## Data

Everything is stored in the browser's `localStorage`:

| Key | Contents |
|---|---|
| `constructionEstimatorSettings` | company & pricing settings, estimate counter |
| `constructionEstimatorServices` | service list |
| `constructionEstimatorSavedEstimates` | saved estimates |
| `constructionEstimatorCRM` | CRM projects |
| `constructionEstimatorCategories` | custom service categories |

Estimates and CRM projects also store the structured address fields
`addressStatus` (verified / unverified / needs_review), `addressStreetNumber`, `addressRoute`, `addressUnit`,
`addressCity`, `addressState`, `addressPostalCode`, `addressCountry`, `addressLatitude`, `addressLongitude`,
`addressPlaceId` and `addressLastVerifiedAt`. Older records with only `address` keep working (*Unverified*).

With shared cloud data, each Base44 app keeps its own copy of these keys (`…@<app id>`), plus its
sign-in (`base44_access_token@<app id>`), sync bookkeeping (`constructionEstimatorCloudMeta@…`) and
conflict copies (`constructionEstimatorCloudConflicts@…`); see docs/BASE44_SETUP.md.

CRM projects also keep their Financial Dashboard records in `finance` (only when there are some; see
docs/FINANCIAL_DASHBOARD.md). Their attachments are stored with the photos (owner `fin:<project>:<record>`).

CRM photos are stored in the browser's IndexedDB (database `constructionEstimatorPhotos`),
resized to at most 1600 px as JPEG.

## Structure

```
index.html          page layout (5 pages + modals + print template)
css/styles.css      styles, responsive layout, print layout
js/core.js          shared helpers (escaping, money, dates, storage, modals)
js/calc.js          the single calculation engine
js/config.js        deployment config (Google Maps key placeholder, address region)
js/settings.js      settings + estimate numbering
js/address.js       address verification (Google Places loader, autocomplete, status, data model)
js/categories.js    main + custom service categories
js/services.js      services database & Services page
js/estimates.js     Estimate Builder, Saved Estimates, Print/PDF, Email
js/changeorders.js  change orders: numbering, credits, contract total, CRM / invoice / signing pieces
js/crm.js           CRM pipeline and Estimate ↔ CRM links
js/projects.js      📁 Projects tab: several projects per customer, several estimates per project
js/financials.js    💰 Financials menu page (all projects, totals, CSV)
js/finance.js       Financial Dashboard tab of a CRM project (records, calculations, filters, attachments)
js/photos.js        CRM project photos (IndexedDB, resizing, gallery)
js/cloud.js         shared cloud data: Base44 sign-in and sync (off without an app id)
js/importer.js      CSV / Excel import, backup export & restore
js/app.js           navigation and start-up
```

## Run

Open `index.html` in a browser. It is a static site, so it can be deployed directly to
GitHub Pages or Vercel.
